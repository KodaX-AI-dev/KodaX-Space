# turns the finished renders into the pictures the app ships: a little less noise, then JPEG
import sys, os, numpy as np
from PIL import Image
src=os.path.dirname(os.path.abspath(__file__))+'/final/'; out=os.path.dirname(os.path.abspath(__file__))+'/../../apps/desktop/public/slide-pictures/'
os.makedirs(out,exist_ok=True)
def clean(a,r=2,sr=.045):
    acc=np.zeros_like(a); w=np.zeros(a.shape[:2]+(1,),a.dtype)
    pad=np.pad(a,((r,r),(r,r),(0,0)),mode='edge'); H,W=a.shape[:2]
    for dy in range(-r,r+1):
        for dx in range(-r,r+1):
            b=pad[r+dy:r+dy+H,r+dx:r+dx+W]; d=((b-a)**2).mean(2,keepdims=True)
            k=np.exp(-d/(2*sr*sr))*np.exp(-(dx*dx+dy*dy)/(2*1.4**2)); acc+=b*k; w+=k
    return acc/w
for f in sorted(os.listdir(src)):
    n=f[:-4]; t=out+'space-'+n+'.jpg'
    if os.path.exists(t) and os.path.getmtime(t)>os.path.getmtime(src+f) and '-f' not in sys.argv: continue
    im=Image.open(src+f).convert('RGB'); a=np.asarray(im,np.float32)/255
    if n not in('silk','wave','ridge'): a=clean(clean(a))
    if n=='bloom': # the picture ends in the black of the page around it
        h,w=a.shape[:2]; y,x=np.mgrid[0:h,0:w]; e=np.minimum.reduce([x,w-1-x,y,h-1-y])/70.; k=np.clip(e,0,1)[...,None]; k=k*k*(3-2*k)
        page=np.array([0x0a,0x09,0x0b],np.float32)/255; a=a*k+page*(1-k); l=a.max(2,keepdims=True); m=np.clip((l-.075)/.07,0,1); m=m*m*(3-2*m); a=a*m+page*(1-m)
    a=np.clip(a+(np.random.default_rng(1).random(a.shape[:2]+(1,),np.float32)-.5)*.012,0,1)
    Image.fromarray((a*255+.5).astype(np.uint8)).save(t,quality=86,optimize=True,progressive=True,subsampling=0 if n=='ridge' else 2)
    print(n, im.size, os.path.getsize(t)//1024,'KB')
