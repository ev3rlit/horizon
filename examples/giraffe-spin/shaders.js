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
 role=int(round(tag));uvLeaf=vec2(0.); C=paint;
 if(kind==1){
   mat2 rot=mat2(turn.x,-turn.y,turn.y,turn.x);
   p.xz=rot*p.xz;
   n.xz=rot*n.xz;
 }else if(kind==4){
   role=10;
   vec2 along=vec2(cos(normal.x),sin(normal.x)),side=vec2(-along.y,along.x);
   float a=normal.y,co=cos(a),si=sin(a);
   float fade=1.-smoothstep(17.,23.,distance(p+move,eye));
   vec3 q=original*normal.z*fade;
   float gust=sin(clock*1.46+p.x*.68+p.z*1.32);
   p.xz+=along*(co*q.x-si*q.y)+side*q.z;
   p.y+=si*q.x+co*q.y;
   p.x+=.126*gust*q.x;
   p.y+=.061*sin(clock*3.3+normal.x+q.x*4.)*q.x;
   vec2 slope=-along*si+side*corner.y*.62;
   n=vec3(slope.x,co,slope.y);
   C*=corner.x;
   uvLeaf=corner;
 }else if(kind==3){
   vec3 root=p+move;
   float distanceToEye=distance(root,eye);
   float near=smoothstep(.12,.46,dot(root-eye,forward)/length(focus-eye));
   float gust=.20*sin(p.x*.94+p.z*1.87+clock*1.91)+.085*sin(p.z*5.9+clock*3.3+normal.z);
   float h=normal.y*near;
   if(gl_VertexID<6){
     role=-3;
     float y=1.-corner.y;
     float coverage=1.-smoothstep(22.,29.,distanceToEye);
     float width=normal.x*near*coverage;
     vec3 across=normalize(right+vec3(.41*cos(normal.z),0.,.41*sin(normal.z)));
     p+=across*((corner.x-.5)*width);
     p.x+=gust*h*y;
     p.y+=y*h;
     uvLeaf=(mix(vec2(.008),vec2(.992),corner)+vec2(0.,1.))*.5;
     C*=mix(vec3(.44,.54,.48),vec3(1.1,1.12,1.0),y);
     n=vec3(sin(normal.z)*.36,.83,.4*cos(normal.z));
   }else{
     role=8;
     float j=float((gl_VertexID-6)/9);
     float phi=normal.z+j*2.4;
     vec2 along=vec2(cos(phi),sin(phi)),side=vec2(-along.y,along.x);
     float y=corner.y;
     float width=(1.-smoothstep(3.5,7.6,distanceToEye))*.012*h*(1.-y*y);
     p.xz+=along*normal.x*(.14+.27*y*y)+side*corner.x*width;
     p.x+=gust*h*y*y;
     p.y+=h*y*(1.02+.22*sin(j+normal.z));
     C*=mix(vec3(.46,.53,.33),vec3(1.36,1.23,1.21),y);
     n=vec3(along.x,.51+y*.57,along.y);
   }
 }else if(kind==0 && role==11){
   p.x+=corner.x*.014*sin(clock*1.8+p.x*1.33+p.z*1.56);
 }else if(tag<0. && kind==0){
   bool leaf=role>=-2;
   float y=1.-corner.y;
   float wind=sin(clock*1.8+p.x*1.33+p.z*1.56+normal.z*.27);
   float scale=leaf?1.:1.-smoothstep(14.,24.,distance(p+move,eye));
   vec3 viewPos=p+move-eye;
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
 N=n*inversesqrt(max(dot(n,n),1e-16));
 vec3 delta=P-focus;
 S=vec3((delta.xz-delta.y*sun.xz)/13.,-delta.y/13.);
 vec3 q=P-eye; float z=dot(q,forward);
 gl_Position=pass==1?vec4(S,1.):vec4(vec2(dot(q,right),dot(q,up))*lens,z*1.0005-.075,z);
 // Keep the silhouette readable under an overhanging bough. Full depth
 // is retained at the hooves and in the light's shadow pass.
 if(pass==0 && kind==1) gl_Position.z-=.057*smoothstep(.04,.36,original.y);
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
 if(role<0){
   vec4 sampleColor=texture(plants,uvLeaf);
   if(sampleColor.a<.33)discard;
   sampleColor.rgb/=sampleColor.a;
   base*=sampleColor.rgb;

   if(role==-4)base=mix(sampleColor.rgb*C,C*sampleColor.rgb*vec3(.81,.96,.48),step(sampleColor.r*1.04,sampleColor.g));
 }
 // Clip plants between the lens and the moving subject, including
 // the crown at adult neck height. Avoid cutting the grass-covered ground.
 if(kind==4 || (kind==0 && (role==-1||role==-2||role>=9||abs(N.y)<.67))){
   vec3 v=P-eye;float z=dot(v,forward);
   float range=distance(focus,eye);
   if(z<range*.68 && P.y>focus.y-range*.27){
     // The muzzle moves sideways when grazing. Fade a whole branch when
     // the camera is inside the crown instead of leaving a narrow peephole.
     float r=length(vec2(.98*dot(v,right),.88*dot(v,up)))/z;
     float visible=smoothstep(.35,.45,r)*smoothstep(.25,.39,z/range);
     if(hash(floor(gl_FragCoord.xyz)).x>=visible) discard;
   }
 }
 if(kind==0&&role==9){
   vec2 bark=vec2(P.x*52.+P.z*31.,P.y*5.);
   float grooves=sin(bark.x+sin(bark.y*.77)+.3*sin(P.y*18.));
   base*=.94+.14*grooves+.12*hash(floor(vec3(bark*2.,0.))).z;
 }
 if(kind==4){
   float width=max(.019,fwidth(uvLeaf.y)*.6);
   base+=vec3(.15,.145,.038)*(1.-smoothstep(.0,width,abs(uvLeaf.y)))*smoothstep(.66,1.,uvLeaf.x);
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
 if(role<0||kind==4)rgb=mix(rgb,base*vec3(1.14,1.08,.88),.22);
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
