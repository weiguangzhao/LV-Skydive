"""Read-only Skydive client. No actuator messages. One request obtains one RGB group."""
import base64, os, socket, time, json, struct
from contextlib import contextmanager
from io import BytesIO
import numpy as np
from PIL import Image, ImageOps

@contextmanager
def feed(endpoint):
    if endpoint not in ('control','video'):
        raise ValueError('endpoint')
    with socket.create_connection(('127.0.0.1',8765),timeout=3) as s:
        s.settimeout(4)
        key=base64.b64encode(os.urandom(16)).decode()
        s.sendall(('GET /'+endpoint+' HTTP/1.1\r\nHost: 127.0.0.1:8765\r\nOrigin: http://127.0.0.1:8765\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: '+key+'\r\nSec-WebSocket-Version: 13\r\n\r\n').encode())
        with s.makefile('rb') as f:
            if b' 101 ' not in f.readline(256):
                raise RuntimeError('upgrade failed')
            for _ in range(40):
                if f.readline(2048) in (b'\r\n',b''):break
            else:raise RuntimeError('headers')
            yield s,f

def recv(f):
    h=f.read(2)
    if len(h)!=2:raise RuntimeError('closed')
    size=h[1]&127
    if size==126:size=struct.unpack('!H',f.read(2))[0]
    if size==127:size=struct.unpack('!Q',f.read(8))[0]
    if size>8000000 or h[1]&128 or not h[0]&128:raise RuntimeError('packet size')
    return h[0]&15,f.read(size)

SOURCES={2:('scene','scene2'),4:('scene','scene2','left','right')}

def sample(count=2,hd=False):
    w,h=(848,480) if hd else (512,288)
    cameras=SOURCES[count]
    wanted={name+'.color' for name in cameras}
    channels=live=None
    with feed('control') as (_,f):
        for _ in range(12):
            op,p=recv(f)
            if op!=1:continue
            message=json.loads(p)
            if 'info' in message:
                channels=message['info']['channels']
            if 'state' in message:
                live=message['state']['cameras']
            if channels is not None and live is not None:break
    if not channels or not live:raise RuntimeError('channels')
    raw={}
    with feed('video') as (s,f):
        now=time.time()
        key=os.urandom(4)
        s.sendall(b'\x81\x84'+key+bytes(a^b for a,b in zip(b'next',key)))
        for _ in range(55):
            op,p=recv(f)
            if op==1:break
            if op!=2 or not p or p[0]>=len(channels):continue
            name=channels[p[0]]
            if name in wanted and live.get(name,{}).get('live') and len(p)>4:
                raw[name]=p[1:]
    if not all(x+'.color' in raw for x in ('scene','scene2')):
        raise LookupError('outside cameras unavailable')
    if wanted.difference(raw):raise LookupError('wrists')
    images=[];names=[];masks=[]
    for name in cameras:
        with Image.open(BytesIO(raw[name+'.color'])) as jpeg:
            im=jpeg.convert('RGB')
        mask=np.ones((h,w),bool)
        if name in ('left','right'):
            fit=ImageOps.contain(im,(w,h),method=Image.Resampling.LANCZOS)
            x=(w-fit.width)//2;y=(h-fit.height)//2
            im=Image.new('RGB',(w,h),(124,116,103))
            im.paste(fit,(x,y))
            mask.fill(False);mask[y:y+fit.height,x:x+fit.width]=True
        else:
            im=im.resize((w,h),Image.Resampling.LANCZOS)
        names.append(name);images.append(np.asarray(im));masks.append(mask)
    return now,names,np.stack(images),np.stack(masks)
