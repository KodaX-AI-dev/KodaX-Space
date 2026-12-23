#version 300 es
precision highp float; precision highp int;
//DEFS
uniform vec2 R; uniform float F; out vec4 o;
#define PI 3.14159265
uint st;
uint pcg(uint v){uint s=v*747796405u+2891336453u;uint w=((s>>((s>>28u)+4u))^s)*277803737u;return (w>>22u)^w;}
float rnd(){st=pcg(st);return float(st)/4294967295.;}
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n2(p);p=mat2(1.6,1.2,-1.2,1.6)*p+3.1;a*=.5;}return s;}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float sph(vec3 p,float r){return length(p)-r;}
float box(vec3 p,vec3 b,float r){vec3 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r;}
float cyl(vec3 p,float h,float r,float e){vec2 d=abs(vec2(length(p.xz),p.y))-vec2(r,h)+e;return min(max(d.x,d.y),0.)+length(max(d,0.))-e;}
float tor(vec3 p,vec2 t){return length(vec2(length(p.xz)-t.x,p.y))-t.y;}
struct M{vec3 c;float rough;float coat;float glass;vec3 e;};
int id;
void hit(inout float d,float x,int m){if(x<d){d=x;id=m;}}
float map(vec3 p);
M mat(int m,vec3 p,vec3 n);
vec3 sky(vec3 d);
void cam(out vec3 ro,out vec3 ta,out float fov,out float ap,out float fd);
vec3 sunD();vec3 sunC();float sunS();
SCENE
vec3 nor(vec3 p){vec2 e=vec2(.0006,-.0006);return normalize(e.xyy*map(p+e.xyy)+e.yyx*map(p+e.yyx)+e.yxy*map(p+e.yxy)+e.xxx*map(p+e.xxx));}
#ifndef STEPS
#define STEPS 220
#endif
#ifndef FAR
#define FAR 40.
#endif
#ifndef RELAX
#define RELAX .8
#endif
float march(vec3 ro,vec3 rd,float s){float t=.002;for(int i=0;i<STEPS;i++){float d=map(ro+rd*t)*s;if(d<.0004*(1.+t*.3))return t;t+=d*RELAX;if(t>FAR)break;}return -1.;}
vec3 cosd(vec3 n){float u=rnd(),v=rnd()*2.*PI;float z=1.-2.*u,r=sqrt(max(0.,1.-z*z));return normalize(n+vec3(r*cos(v),r*sin(v),z)*.999);}
vec3 cone(vec3 d,float s){vec3 a=normalize(cross(d,abs(d.y)<.9?vec3(0,1,0):vec3(1,0,0))),b=cross(d,a);float r=sqrt(rnd())*s,v=rnd()*2.*PI;return normalize(d+(a*cos(v)+b*sin(v))*r);}
vec3 trace(vec3 ro,vec3 rd){
  vec3 L=vec3(0),T=vec3(1);float side=1.;bool spec=true;
  for(int b=0;b<7;b++){
    float t=march(ro,rd,side);
    if(t<0.){vec3 s=sky(rd);if(!spec)s=min(s,vec3(3.));L+=T*s;if(spec){float q=dot(rd,sunD());L+=T*sunC()*smoothstep(cos(sunS()*1.3),cos(sunS()*.7),q)*(b==0?0.:.6);}break;}
    vec3 p=ro+rd*t;map(p);int m=id;vec3 n=nor(p)*side;M a=mat(m,p,n);
    L+=T*a.e;
    if(a.glass>0.){
      float ior=1.45,eta=side>0.?1./ior:ior;float c=clamp(-dot(rd,n),0.,1.);float f0=pow((1.-ior)/(1.+ior),2.);vec3 rf=refract(rd,n,eta);float fr=f0+(1.-f0)*pow(1.-(side>0.?c:sqrt(max(0.,1.-eta*eta*(1.-c*c)))),5.);
      if(dot(rf,rf)<.001)fr=1.;
      if(side<0.)T*=exp(-(1.-a.c)*t*a.glass);
      if(rnd()<fr){rd=reflect(rd,n);ro=p+n*.003;}else{rd=rf;ro=p-n*.003;side=-side;}
      rd=normalize(rd+a.rough*(cosd(n)-n)*.5);spec=true;continue;
    }
    float fr=a.coat*(.04+.96*pow(1.-clamp(-dot(rd,n),0.,1.),5.));
    if(rnd()<fr){rd=normalize(reflect(rd,n)+a.rough*(cosd(n)-n));if(dot(rd,n)<0.)break;ro=p+n*.003;spec=true;continue;}
    T*=a.c;ro=p+n*.003;
    vec3 l=cone(sunD(),sunS());float nl=dot(n,l);
    if(nl>0.&&march(ro,l,1.)<0.)L+=T*sunC()*nl;
    rd=cosd(n);spec=false;
    if(b>2){float q=max(T.x,max(T.y,T.z));if(rnd()>q)break;T/=q;}
  }
  return min(L,vec3(8.));
}
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
#ifndef TONE
#define TONE(c) pow(aces(c),vec3(1./2.2))
#endif
void main(){
  st=uint(gl_FragCoord.x)*1973u+uint(gl_FragCoord.y)*9277u+uint(F)*26699u+1u;st=pcg(st);
  vec2 u=(gl_FragCoord.xy+vec2(rnd(),rnd())-.5-.5*R)/R.y*2.;
  vec3 ro,ta;float fov,ap,fd;cam(ro,ta,fov,ap,fd);
  vec3 f=normalize(ta-ro),r=normalize(cross(f,vec3(0,1,0))),q=cross(r,f);
  vec3 d=normalize(f+(r*u.x+q*u.y)*fov);
  if(ap>0.){vec3 fp=ro+d*fd/dot(d,f);float a=rnd()*2.*PI,z=sqrt(rnd())*ap;ro+=(r*cos(a)+q*sin(a))*z;d=normalize(fp-ro);}
  vec3 c=trace(ro,d);if(any(isnan(c))||any(isinf(c)))c=vec3(0);
  o=vec4(c,1);
}
