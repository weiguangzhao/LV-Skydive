"""Organized point cleanup and density-aware sampling. Does not move measured points."""
import numpy as np
import struct

LIMIT=68000
# Coarse workspace relative to the same tabletop as the original display.
LOW=np.array([-.62,-.28,-.21],np.float32)
HIGH=np.array([.65,.81,.76],np.float32)

def supported(xyz,valid,step):
    # Use each view's structured pixels. Never average across a depth edge.
    row,col=np.nonzero(valid)
    p=xyz[row,col]
    radius2=(2.8*step[row,col])**2
    pad=np.pad(xyz,((2,2),(2,2),(0,0)),constant_values=np.nan)
    good=np.pad(valid,2)
    count=np.zeros(len(p),np.uint8)
    for y,x in ((1,1),(1,2),(1,3),(2,1),(2,3),(3,1),(3,2),(3,3),(0,2),(2,0),(2,4),(4,2)):
        v=pad[row+y,col+x]-p
        count+=(np.einsum('ij,ij->i',v,v)<=radius2)&good[row+y,col+x]
    return count>=3

def choose(p,color,step,ratio,focus,limit):
    q=p/ratio
    x,y,z=q.T
    # Dark grippers in the observed work volume, not a semantic hand mask.
    # Low points near the tabletop and bright surfaces remain in the context.
    gray=(color[:,0].astype(np.uint16)+color[:,1]+color[:,2])
    hand=(np.abs(x)<.54)&(y>-.245)&(y<.6)&(z>.018)&(z<.55)&(gray<342)
    if focus is None:
        main=hand&(gray<231)
        near=hand&~main
    else:
        delta=q-np.asarray(focus,dtype=np.float32)
        main=np.einsum('ij,ij->i',delta,delta)<.16**2
        near=hand&~main
    # Keep background coverage even if a dark region fills the view.
    groups=[np.flatnonzero(main),np.flatnonzero(near),np.flatnonzero(~(main|near))]
    cap=min(len(q),limit)
    if cap==len(q):
        budget=list(map(len,groups))
    else:
        foreground=min(round(cap*.64),len(groups[0])+len(groups[1]))
        foreground=max(foreground,cap-len(groups[2]))
        first=min(max(round(foreground*.82),foreground-len(groups[1])),len(groups[0]))
        budget=[first,foreground-first,cap-foreground]
    # Draw one point from every disjoint scanline stratum.
    # Fill each occupied stratum evenly instead of picking random frames.
    selected=np.zeros(len(q),bool)
    diam=np.empty(len(q),np.float32)
    for g,n in zip(groups,budget):
        if n==0:continue
        if len(g)>n:
            rng=np.random.default_rng(97)
            edges=np.arange(n+1)*len(g)//n
            idx=edges[:-1]+(rng.random(n)*np.diff(edges)).astype(np.intp)
            keep=g[idx]
        else:keep=g
        selected[keep]=True
        fill=np.sqrt(len(g)/n)
        diam[keep]=np.clip(1.75*step[keep]*fill,.0016*ratio,.014*ratio)
    return selected,diam[selected]

def build(rgb,names,masks,local,cam,scale,conf,when,focus=None):
    h,w=rgb.shape[1:3]
    xyz=(np.einsum('tij,thwj->thwi',cam[:,:3,:3],local)+cam[:,None,None,:3,3])*scale
    valid=masks & np.isfinite(xyz).all(-1) & (conf>=.06)
    patch=xyz[1,round(211*h/288):round(263*h/288),round(210*w/512):round(369*w/512)]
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
    ratio=float(np.clip(np.linalg.norm(cam[1,:3,3]*scale-c)/.56,.7,1.65))
    chunks=[]
    for i in range(len(names)):
        pt=(xyz[i]-c)@basis
        ok=valid[i]&((pt>ratio*LOW)&(pt<ratio*HIGH)).all(-1)
        if not ok.any():continue
        # Local point spacing in the image grid. Use the smaller adjacent step
        # to avoid treating the gap to the background as a sampling interval.
        dx=np.diff(local[i],axis=1)
        dy=np.diff(local[i],axis=0)
        a=np.einsum('ijk,ijk->ij',dx,dx)
        b=np.einsum('ijk,ijk->ij',dy,dy)
        st=np.sqrt(np.fmin(np.pad(a,((0,0),(0,1)),mode='edge'),np.pad(b,((0,1),(0,0)),mode='edge')))*scale
        nominal=local[i,:,:,2]*scale/(.69*w)
        step=np.clip(np.where(np.isfinite(st),st,nominal),nominal*.78,nominal*1.8)
        keep=supported(pt,ok,step)
        chunks.append((pt[ok][keep],rgb[i][ok][keep],step[ok][keep]))
    if not chunks:raise ValueError('empty')
    p,color,spacing=(np.concatenate(a) for a in zip(*chunks))
    if len(p)<2000:raise ValueError('sparse cloud')
    sel,diam=choose(p,color,spacing,ratio,focus,LIMIT)
    code=np.empty((len(diam),9),dtype='u1')
    code[:,:6]=np.rint(p[sel]*1000).astype('<i2').view('u1').reshape(-1,6)
    r,g,b=color[sel].astype('uint16').T
    code[:,6:8]=(((r>>3)<<11)|((g>>2)<<5)|(b>>3)).astype('<u2').view('u1').reshape(-1,2)
    # Diameter is expressed in normalized display units. Header also carries
    # the exact normalization used for picking a 3D region in later frames.
    code[:,8]=np.clip(np.rint(diam*(10000/ratio)),1,255).astype('u1')
    return struct.pack('<4sIIdf',b'PI4D',len(code),len(names),when,ratio)+code.tobytes()
