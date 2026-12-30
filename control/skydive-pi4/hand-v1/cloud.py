"""RGB geometry in a scene2 tabletop display frame, never the robot frame."""
import numpy as np
import struct

def pack(p,rgb,names,when):
    if len(p)<2000:raise ValueError('sparse cloud')
    if len(p)>68000:
        select=np.random.default_rng(97).choice(len(p),68000,replace=False)
        # Keep scanline locality for the lossless transport codec.
        select.sort()
        p=p[select];rgb=rgb[select]
    code=np.empty((len(p),4),dtype='<i2')
    code[:,:3]=np.rint(p*1000).astype('int16')
    r,g,b=rgb.astype('uint16').T
    code[:,3]=((r>>3)<<11)|((g>>2)<<5)|(b>>3)
    # Header: magic, number of points, RGB views, capture request time (seconds).
    return struct.pack('<4sIId',b'PI4C',len(code),len(names),when)+code.tobytes()

def build(rgb,names,masks,local,cam,scale,conf,when):
    xyz=(np.einsum('tij,thwj->thwi',cam[:,:3,:3],local)+cam[:,None,None,:3,3])*scale
    valid=masks & np.isfinite(xyz).all(-1) & (conf>=.06)
    # Use a small piece of the observed worktop as a level reference.
    patch=xyz[1,211:263,210:369]
    s=patch[np.isfinite(patch).all(-1)]
    if len(s)<50:raise ValueError('table')
    pts=s
    for _ in range(5):
        c=pts.mean(0)
        q=pts-c
        z=np.linalg.eigh(q.T@q)[1][:,0]
        err=np.abs((s-c)@z)
        pts=s[err<max(.002,2.9*np.median(err))]
    if z@cam[1,:3,1]>0:z=-z
    x=cam[1,:3,0];x=x-z*(x@z);x=x/np.linalg.norm(x)
    basis=np.stack((x,np.cross(z,x),z),axis=1)
    if not np.isfinite(basis).all():raise ValueError('plane fit')
    p=(xyz[valid]-c)@basis
    # The crop follows the predicted camera distance, not a fixed robot origin.
    ratio=np.clip(np.linalg.norm(cam[1,:3,3]*scale-c)/.56,.7,1.65)
    keep=((p>ratio*np.array([-.62,-.28,-.21])) & (p<ratio*np.array([.65,.81,.76]))).all(-1)
    return pack(p[keep],rgb[valid][keep],names,when)


def compress_packet(packet):
    """Group the eight bytes per point into planes, then losslessly compress."""
    import zlib
    header,stride=(24,9) if packet[:4]==b'PI4D' else (20,8)
    planes=np.frombuffer(packet,dtype='u1',offset=header).reshape(-1,stride).T
    return packet[:header]+zlib.compress(planes.tobytes(),1)
