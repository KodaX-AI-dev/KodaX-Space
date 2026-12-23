#version 300 es
precision highp float;
//DEFS
uniform vec2 R; uniform float F; out vec4 o;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float rdg(vec2 p){float a=.5,s=0.,w=1.;for(int i=0;i<6;i++){float n=1.-abs(n2(p)*2.-1.);n*=n*w;w=clamp(n*1.9,0.,1.);s+=n*a;p=mat2(1.6,1.2,-1.2,1.6)*p+2.7;a*=.47;}return s;}
float cone(vec2 p,vec2 c,float h,float r){float x=length((p-c)*vec2(1.,.85));return h*pow(max(0.,1.-x/r),1.18);}
float H(vec2 p){ // one summit in the middle, lower ones beside it
  vec2 w=p+.32*vec2(n2(p*1.3)-.5,n2(p*1.3+7.)-.5);
  float m=max(max(cone(w,vec2(.05,-.3),2.75,3.3),cone(w,vec2(-1.75,-.1),1.5,2.5)),max(cone(w,vec2(1.7,-.35),1.7,2.7),max(cone(w,vec2(3.3,.0),.95,2.2),cone(w,vec2(-3.4,.1),1.0,2.2))));
  float r=rdg(w*.85+vec2(2.2,1.2));
  return m*(.72+.36*r)+.10*rdg(p*.9)*smoothstep(4.6,2.,abs(p.x));}
void main(){
  vec2 j=vec2(h1(gl_FragCoord.xy+F*1.7),h1(gl_FragCoord.yx+F*2.3+9.))-.5;
  vec2 u=(gl_FragCoord.xy+j-.5*R)/R.y*2.;
  float v0=length(u*vec2(.55,.9));u.x-=SHIFT;u*=SCALE;
  vec3 ro=vec3(0,2.7,8.6),ta=vec3(0,1.18,0);vec3 f=normalize(ta-ro),r=normalize(cross(f,vec3(0,1,0))),q=cross(r,f);
  vec3 d=normalize(f+(r*u.x+q*u.y)*.285);
  float t=4.;bool ok=false;for(int i=0;i<420;i++){vec3 p=ro+d*t;float h=p.y-H(p.xz);if(h<.0012*t){ok=true;break;}t+=max(h*.30,.004);if(t>14.)break;}
  float v=v0;vec3 bg=mix(BG1,BG0,smoothstep(.1,1.5,v));vec3 c=bg;
  if(ok){vec3 p=ro+d*t;float e=.01;vec3 n=normalize(vec3(H(p.xz-vec2(e,0))-H(p.xz+vec2(e,0)),2.*e,H(p.xz-vec2(0,e))-H(p.xz+vec2(0,e))));
    float k=GRID;vec2 g=p.xz*k;vec2 dst=abs(fract(g-.5)-.5);
    // width in pixels, whatever the slope
    float px=t*.285*2./R.y*k;float sx=max(.18,abs(dot(d,normalize(cross(n,vec3(0,0,1))))));
    float wz=px*WIDTH/max(.12,abs(dot(d,n)))*.55+px*.3;float wx=px*WIDTH*.8;
    float l=max(smoothstep(wx,wx*.2,dst.x)*.9,smoothstep(wz,wz*.2,dst.y)*.55);
    float high=smoothstep(.0,2.1,p.y);float fade=smoothstep(5.6,1.6,abs(p.x))*smoothstep(3.4,.6,p.z);
    c=mix(bg*.94,bg,1.-fade*.6);
    c+=mix(LINE0,LINE1,high)*l*fade*(.16+.95*high)*(.6+.6*clamp(dot(n,normalize(vec3(-.6,.5,.4))),0.,1.));}
  c+=(h1(gl_FragCoord.xy+F*3.)-.5)*.008;
  o=vec4(c,1);
}
