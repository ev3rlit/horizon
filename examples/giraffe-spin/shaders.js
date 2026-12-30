export const skyVertex = `#version 300 es
out vec2 clip;
void main(){
 clip=vec2(gl_VertexID==2?3.:-1.,gl_VertexID==1?3.:-1.);
 gl_Position=vec4(clip,1.,1.);
}`
export const view = `
precision highp float; precision highp int;
uniform vec3 eye,right,up,forward,focus;
uniform vec2 lens;
uniform float clock;
const vec3 sun=vec3(-.68,1.,.43);
`
export const skyFragment =
  `#version 300 es
` +
  view +
  `
in vec2 clip;
out vec4 color;
float cloud(vec2 p,vec2 c,float r){
  return smoothstep(-.003,.008,r-length(p-c));
}
void main(){
 vec3 d=normalize(forward+right*clip.x/lens.x+up*clip.y/lens.y);
 vec3 sky=mix(vec3(1.,.886,.66),vec3(.21,.75,.93),smoothstep(-.05,.26,d.y));
 sky=mix(sky,vec3(.054,.46,.87),smoothstep(.13,.72,d.y));
 float glow=max(0.,dot(d,normalize(vec3(-.67,.57,-.92))));
 sky+=vec3(.45,.29,.08)*pow(glow,16.);
 // Rounded banks, scooped undersides and bright sunlit caps.
 vec2 uv=vec2(atan(d.x,-d.z)*2.54648+clock*.005,d.y*3.4);
 for(int i=-1;i<=1;i++){
  float n=floor(uv.x)+float(i),t=sin(mod(n,16.)*42.2);
  vec2 p=vec2(uv.x-n-.48,uv.y-.75-.17*t);
  p.x/=.79+.26*cos(mod(n,16.)*34.);
  n=mod(n,16.); p.y*=1.06+.25*sin(n*39.);
  p.x*=t<-.11?-1.:1.;
  p+=.012*vec2(sin(p.y*38.+n),sin(p.x*37.+n));
  p.y+=.012*cos(p.x*25.+n);
  float a=max(max(cloud(p,vec2(-.28,.03),.164),cloud(p,vec2(-.06,.105),.267)),max(cloud(p,vec2(.18,.06),.18),cloud(p,vec2(.33,.01),.11)));
  a*=smoothstep(-.102,-.077,p.y+.02*cos(p.x*8.));
  sky=mix(sky,mix(vec3(1.,.91,.78),vec3(1.,1.,.96),smoothstep(-.065,.14,p.y)),a*.95);
 }
 color=vec4(sky,1.);
}`
export const vertex =
  `#version 300 es
` +
  view +
  `
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 paint;
layout(location=3) in float tag;
layout(location=5) in vec2 corner;
layout(location=4) in vec3 original;
uniform vec3 move;
uniform vec2 turn;
uniform int pass,kind;
out vec3 N,C,P,R,S;
out vec2 uvLeaf;
flat out int role;
void main(){
 vec3 p=pos,n=normal;
 role=int(round(tag));uvLeaf=vec2(0.);
 if(kind==1){
   mat2 rot=mat2(turn.x,-turn.y,turn.y,turn.x);
   p.xz=rot*p.xz;
   n.xz=rot*n.xz;
 }else if(tag<0. && kind==0){
   bool leaf=role>=-2;
   float y=1.-corner.y;
   float wind=sin(clock*1.8+p.x*1.33+p.z*1.56+normal.z*.27);
   float scale=leaf?1.:1.-smoothstep(14.,24.,distance(p,eye));
   vec3 viewPos=p-eye;
   float range=length(focus-eye);
   float near=smoothstep(.12,.53,dot(viewPos,forward)/range);
   if(!leaf)scale*=near;
   p+=right*((corner.x-.5)*normal.x*scale+normal.y*y*wind*(leaf?.039:.23));
   p.y+=y*normal.y*scale;
   n=normalize(vec3(.28*sin(normal.z),.9,.35*cos(normal.z)));
   int cell=-role-1;
   uvLeaf=(mix(vec2(.004),vec2(.996),corner)+vec2(float(cell%2),float(cell/2)))*.5;
 }
 P=p+move; R=original;
 N=n*inversesqrt(max(dot(n,n),1e-16)); C=paint;
 vec3 delta=P-focus;
 S=vec3((delta.xz-delta.y*sun.xz)/13.,-delta.y/13.);
 vec3 q=P-eye; float z=dot(q,forward);
 gl_Position=pass==1?vec4(S,1.):vec4(vec2(dot(q,right),dot(q,up))*lens,z*1.0005-.075,z);
}`
export const fragment =
  `#version 300 es
` +
  view +
  `
in vec3 N,C,P,R,S;
in vec2 uvLeaf;
uniform sampler2D plants;
flat in int role;
out vec4 color;
uniform int kind;
uniform highp sampler2DShadow shadow;
vec3 hash(vec3 p){
 p=fract(p*vec3(.1031,.11369,.13787));
 p+=dot(p,p.yzx+19.19);
 return fract((p.xxy+p.yxx)*p.zyx);
}
vec3 fur(){
 vec3 p=R/.158;
 p.y+=1.5*smoothstep(1.1,1.55,R.y);
 p+=.048*sin(p.yzx*2.9+p*1.4);
 float first=10.,second=10.,v=0.;
 for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) for(int k=-1;k<=1;k++){
   vec3 o=vec3(i,j,k), r=hash(floor(p)+o);
   vec3 q=o+.15+.7*r-fract(p); float d=dot(q,q);
   if(d<first){second=first; first=d; v=r.x;}else second=min(second,d);
 }
 float edge=sqrt(second)-sqrt(first)-.067*first;
 float mask=smoothstep(.02,.093,edge)*smoothstep(.28,.54,R.y);
 if(role==2) mask*=smoothstep(1.65,1.79,R.y);
 if(role==3) mask*=.43;
 return mix(vec3(1.,.755,.32),mix(vec3(.64,.245,.079),vec3(.84,.385,.1),v),mask);
}
void main(){
 vec3 n=normalize(N+vec3(0.,.00001,0.));
 vec3 base=C;
 if(kind==0 && role<0){
   vec4 sampleColor=texture(plants,uvLeaf);
   if(sampleColor.a<.395)discard;
   sampleColor.rgb/=sampleColor.a;
   base*=sampleColor.rgb;
   if(role==-3)base=mix(base,C,smoothstep(.74,.98,uvLeaf.y));
   if(role==-4)base=mix(sampleColor.rgb*C,C*sampleColor.rgb*vec3(.81,.96,.48),step(sampleColor.r*1.04,sampleColor.g));
 }
 if(kind==0 && ((role==-1||role==-2)||abs(N.y)<.67)){
   vec3 v=P-eye;float z=dot(v,forward);
   float r=length(vec2(dot(v,right),dot(v,up)))/z;
   if(z<distance(focus,eye)*.86 && r<.325 && P.y>focus.y-distance(focus,eye)*.26){
     if(hash(floor(gl_FragCoord.xyz)).x>smoothstep(.275,.325,r)) discard;
   }
 }
 if(kind==1 && role>0 && role<4)base=fur();
 vec3 uv=S*.5+.5;
 float lit=1.;
 if(kind!=2 && max(abs(S.x),abs(S.y))<.998){
   float bias=kind==1?.0017:.0028;
   lit=texture(shadow,vec3(uv.xy,uv.z-bias));
   lit=mix(lit,1.,smoothstep(.84,1.,max(abs(S.x),abs(S.y))));
 }
 if(kind==0 && role==0 && n.y>.8){
   vec2 ground=(mat2(.87,.49,-.49,.87)*P.xz)*103.;
   float grain=hash(vec3(floor(ground),4.)).y;
   float edge=length(fract(ground)-.5);
   base*=1.+.075*(grain-.5)*(1.-smoothstep(4.,10.,distance(P,eye)));
   base*=1.-.11*step(.95,grain)*(1.-smoothstep(.1,.38,edge));
 }
 float sunlit=max(dot(n,normalize(sun)),0.);
 vec3 diffuse=vec3(.7,.72,.77)+.086*n.y+lit*sunlit*vec3(.38,.34,.24);
 vec3 rgb=base*diffuse*mix(vec3(.73,.81,.91),vec3(1.),lit);
 if(kind==0 && role<0)rgb=mix(rgb,base*vec3(1.14,1.08,.88),.22);
 if(kind==1){
   rgb+=base*vec3(.12,.096,.06);
   float rim=pow(1.-abs(dot(n,normalize(eye-P))),3.);
   rgb+=vec3(1.,.75,.35)*rim*.135;
   if(role==4)rgb=vec3(1.);
 }
 float distanceToEye=distance(P,eye);
 float fog=kind==2?mix(.24,.88,smoothstep(30.,106.,distanceToEye)):smoothstep(10.,40.,distanceToEye)*.89;
 vec3 haze=mix(vec3(1.,.835,.585),vec3(.99,.89,.77),smoothstep(0.,.23,(P.y-eye.y)/distanceToEye));
 rgb=mix(rgb,haze,fog);
 color=vec4(rgb,1.);
}`

export const shadowFragment = `#version 300 es
precision highp float;
precision highp int;
in vec2 uvLeaf;
flat in int role;
uniform sampler2D plants;
void main(){
 if(role<0 && texture(plants,uvLeaf).a<.44)discard;
}`
