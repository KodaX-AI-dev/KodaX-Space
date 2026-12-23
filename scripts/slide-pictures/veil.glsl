#version 300 es
precision highp float;
//DEFS
uniform vec2 R; uniform float F; out vec4 o;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float fold(vec2 p){
  p+=SEED;vec2 q=vec2(n2(p*.5),n2(p*.5+9.3));vec2 w=p+2.1*(q-.5);
  float a=n2(vec2(w.x*.36+w.y*.55,w.y*1.45-w.x*.62));
  float b=n2(vec2(w.x*.5+w.y*.9,w.y*2.6-w.x*1.15)+3.7);
  float c=n2(vec2(w.x*.5+w.y*1.2,w.y*5.2-w.x*2.2)+11.);
  float e=n2(vec2(w.x*.6+w.y*1.6,w.y*10.5-w.x*4.4)+17.);
  return a*1.0+b*.40+c*.13+e*.035;}
vec3 pal(float t){t=clamp(t,0.,1.);return t<.28?mix(P0,P1,t/.28):t<.55?mix(P1,P2,(t-.28)/.27):t<.80?mix(P2,P3,(t-.55)/.25):mix(P3,P4,(t-.80)/.20);}
void main(){
  vec2 j=vec2(h1(gl_FragCoord.xy+F*1.7),h1(gl_FragCoord.yx+F*2.3+9.))-.5;
  vec2 u=(gl_FragCoord.xy+j-.5*R)/R.y*ZOOM;
  float e=.004;float z=fold(u);vec2 g=vec2(fold(u+vec2(e,0))-z,fold(u+vec2(0,e))-z)/e;
  vec3 n=normalize(vec3(-g*.62,1.));vec3 L=normalize(vec3(-.50,.62,.75));
  float d=dot(n,L);
  vec3 T=normalize(vec3(.80,.45,0)-n*dot(n,vec3(.80,.45,0)));float th=dot(T,normalize(L+vec3(0,0,1)));float s=pow(sqrt(max(0.,1.-th*th)),60.);
  float side=(gl_FragCoord.x/R.x);
  float t=.10+side*TILT+(.74-d)*.80+(.80-z)*.30;
  vec3 c=pal(t);c+=(P0*.5+.5)*s*.16*(1.-clamp(t,0.,1.)*.6);
  float edge=pow(clamp(1.-n.z,0.,1.),1.6);c=mix(c,pal(t+.22),edge*.5);
  c+=(h1(gl_FragCoord.xy*.71+F)-.5)*.012;o=vec4(c,1);}
