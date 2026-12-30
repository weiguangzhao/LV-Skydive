"""On-demand π⁴. One cloud per request, only through the authenticated SSH session."""
import sys,os,select,time,struct,traceback,fcntl,json
from pathlib import Path
here=Path(__file__).resolve().parent
root=here.parent
sys.path[:0]=[str(here),str(root/'vendor/Pi4'),str(root/'vendor/FlexGEMM')]
# Keep stdout exclusively for the framed stream, including during third-party imports.
output=os.fdopen(os.dup(1),'wb',buffering=0)
os.dup2(2,1)
from source_rgb import sample
import detail
from cloud import build,compress_packet
import numpy as np
model=None

def load():
    global model,torch,geometry_confidence
    if model is not None:return
    import torch
    from pi4 import Pi4
    from pi4.postprocess import geometry_confidence
    if not torch.cuda.is_available():raise RuntimeError('CUDA not available')
    if torch.cuda.mem_get_info()[0]<3900*1024*1024:raise RuntimeError('GPU busy')
    file=root/'model.safetensors'
    if not file.is_file():raise FileNotFoundError('checkpoint absent')
    torch.set_num_threads(2)
    model=Pi4.from_pretrained(file).eval().cuda()

def compute(sampled,quality="standard",focus=None):
    when,names,rgb,masks=sampled
    start=time.monotonic()
    with torch.inference_mode():
        images=torch.from_numpy(rgb).cuda().permute(0,3,1,2).float().div_(255.).unsqueeze(0)
        res=model(images)
        pts=res['local_points'][0]
        clean=torch.stack([geometry_confidence(p,c) for p,c in zip(pts,res['confidence'][0])])
        pts=pts.cpu().numpy()
        poses=res['camera_poses'][0].cpu().numpy()
        scale=res['metric_scale'].item()
        clean=clean.cpu().numpy()
    secs=time.monotonic()-start
    args=(rgb,names,masks,pts,poses,scale,clean,when)
    payload=build(*args) if quality=="standard" else detail.build(*args,focus=focus)
    return payload,{'views':names,'gpu':torch.cuda.get_device_name(),'model_ms':round(secs*1000),
        'total_ms':round((time.time()-when)*1000),'points':struct.unpack_from('<I',payload,4)[0],'quality':quality,
        'peak_MiB':int(torch.cuda.max_memory_allocated()/2**20)}

def serve():
    lock=open(root/'tmp/worker.lock','a')
    try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:
        output.write(b'ERR busy\n');return
    # Exit and release the GPU when the view closes or becomes idle.
    while select.select([sys.stdin.buffer],[],[],60)[0]:
        command=sys.stdin.buffer.readline(96)
        if not command or not command.endswith(b'\n'):return
        fields=command.split()
        if len(fields) not in (2,5) or fields[0] not in (b'2',b'4') or fields[1] not in (b'standard',b'hands',b'hd'):return
        count,quality=int(fields[0]),fields[1].decode('ascii')
        focus=tuple(float(v) for v in fields[2:]) or None
        if focus and not all(abs(v)<=1.25 for v in focus):return
        try:load()
        except Exception:
            traceback.print_exc();output.write(b'ERR model\n');return
        try:sampled=sample(count,quality=="hd")
        except LookupError as e:
            output.write(b'ERR wrists\n' if str(e)=='wrists' else b'ERR cameras\n')
            continue
        except Exception:
            traceback.print_exc();output.write(b'ERR video\n');continue
        try:
            packet,_=compute(sampled,quality,focus)
            data=compress_packet(packet)
        except torch.cuda.OutOfMemoryError:
            output.write(b'ERR memory\n');return
        except Exception:
            traceback.print_exc();output.write(b'ERR geometry\n');return
        output.write(('Z1 %d\n'%len(data)).encode())
        pending=memoryview(data)
        while pending:
            written=output.write(pending)
            if not written:raise BrokenPipeError
            pending=pending[written:]

if __name__=='__main__':
    if sys.argv[1:]==['--verify']:
        load()
        print('π⁴ ready:',torch.cuda.get_device_name(),file=sys.stderr)
    elif sys.argv[1:]==['--sample']:
        when,names,images,_=sample()
        print('Read-only RGB sources',names,images.shape,file=sys.stderr)
    elif sys.argv[1:]==['--check']:
        load()
        for _ in range(3):
            _,metrics=compute(sample())
            print(json.dumps(metrics),file=sys.stderr,flush=True)
    elif sys.argv[1:]==['--bench']:
        lock=open(root/'tmp/worker.lock','a')
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        load()
        for i,(n,quality) in enumerate([(2,'hd'),(2,'standard'),(2,'hands'),(2,'hd'),(2,'hd'),(4,'hd'),(4,'standard'),(2,'hd')]):
            torch.cuda.reset_peak_memory_stats()
            start=time.monotonic()
            d=sample(n,quality=="hd")
            assert d[1]==(['scene','scene2'] if n==2 else ['scene','scene2','left','right'])
            payload,metrics=compute(d,quality)
            wire=compress_packet(payload)
            metrics.update(warmup=i<1,bytes=len(wire),elapsed_ms=round((time.monotonic()-start)*1000))
            print(json.dumps(metrics),file=sys.stderr,flush=True)
    elif sys.argv[1:]==['--stdio']:
        try:serve()
        except BrokenPipeError:pass
    else:raise SystemExit('Use --verify, --check, --sample, --bench or --stdio.')
