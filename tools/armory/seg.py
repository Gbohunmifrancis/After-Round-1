import numpy as np
from PIL import Image
from scipy import ndimage as ndi
import os
# Full-resolution (1920px, transparent) clay-hand renders named hand-0.png … hand-5.png.
# hand-0 (fist) is the composite made from hand-1; see README.md in this folder.
RENDERS=os.environ.get("HAND_RENDERS", os.path.join(os.path.dirname(os.path.abspath(__file__)), "renders"))
SRC={n: os.path.join(RENDERS, f"hand-{n}.png") for n in range(6)}
SRC["guard"]=os.path.join(RENDERS, "hand-guard.png")  # made by duel_pose.py
N=1024
def load(n):
    im=Image.open(SRC[n]).convert("RGBA").resize((N,N),Image.LANCZOS)
    return np.asarray(im).astype(np.float32)/255.0
def hsv(rgb):
    r,g,b=rgb[...,0],rgb[...,1],rgb[...,2]
    mx=rgb.max(-1); mn=rgb.min(-1); d=mx-mn+1e-6
    h=np.where(mx==r,((g-b)/d)%6,np.where(mx==g,(b-r)/d+2,(r-g)/d+4))*60
    s=d/(mx+1e-6); return h,s,mx
def masks(a):
    alpha=a[...,3]; hand=alpha>0.5; rgb=a[...,:3]
    h,s,v=hsv(rgb)
    skinlike=(h>=4)&(h<=38)&(s>=0.18)&(s<=0.78)&(v>=0.08)&(v<=0.82)
    green=(rgb[...,1]>rgb[...,0]+0.02)&hand
    rows=green.sum(1)/np.maximum(hand.sum(1),1)
    ys=np.where(rows>0.12)[0]
    top=ys.min()
    cand=hand&(~skinlike)
    cand[:top-6]=False
    cand=ndi.binary_closing(cand,iterations=4)
    cuff=np.zeros_like(hand)
    for y in range(top-6,N):
        xs=np.where(cand[y])[0]
        if len(xs)>8: cuff[y,xs.min():xs.max()+1]=True
    cuff&=hand
    cuff=ndi.binary_opening(cuff,iterations=2)
    # keep largest component
    lab,k=ndi.label(cuff)
    if k>1:
        sizes=ndi.sum(cuff,lab,range(1,k+1)); cuff=lab==(np.argmax(sizes)+1)
    skin=hand&~cuff
    return hand,cuff,skin,top
if __name__=="__main__":
    sheet=Image.new("RGB",(6*256,256),(40,60,90))
    for n in range(6):
        a=load(n); hand,cuff,skin,top=masks(a)
        vis=(a[...,:3]*255).astype(np.uint8).copy()
        vis[cuff]=(vis[cuff]*0.3+np.array([255,0,255])*0.7).astype(np.uint8)
        im=Image.fromarray(vis); bg=Image.new("RGB",(N,N),(40,60,90)); bg.paste(im,mask=Image.fromarray((hand*255).astype(np.uint8)))
        sheet.paste(bg.resize((256,256)),(n*256,0)); print(n,"cuffTop",top,"cuff px",cuff.sum())
    sheet.save("seg.jpg")
