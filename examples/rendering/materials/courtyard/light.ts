import { coatExtent } from './surfaces'
import { tableWidth } from './coat-atlas'

// Atmospheric and planar lighting for the walkthrough. The surface inputs
// come from the same dry and soaked Everlight material declarations.
export const vertex = /* glsl */ `
varying vec3 P,N,C;
varying vec2 surfaceUV;
varying vec3 chart;
attribute vec3 coating;
void main(){
  chart=vec3(coating.xy/65535.,coating.z);
  surfaceUV=uv;
  P=position;
  N=normal;
  C=color;
  gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}`
export const sky = /* glsl */ `
uniform vec3 sun;
uniform float night;
uniform float rain;
float hash(vec2 p){
  vec3 v=fract(p.xyx*vec3(.1031,.103,.0973));
  v+=dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
vec3 air(vec3 d){
  float h=clamp(d.y,0.,1.);
  vec3 a=mix(vec3(1.03,.77,.49),vec3(.23,.51,.91),sqrt(h));
  vec2 u=4.*d.xz/(h+.18);
  float cloud=noise(u)*.6+noise(2.5*u)*.25+noise(6.1*u)*.15;
  a=mix(a,vec3(1.22,1.13,1.05),smoothstep(.46,.8,cloud)*.77);
  a+=vec3(1.6,1.07,.58)*pow(max(0.,dot(d,sun)),18.);
  a=mix(a,vec3(.46,.58,.71)*(.72+.45*cloud),rain*.55);
  return mix(a,vec3(.033,.066,.166)*(.68+cloud),night);
}
vec3 film(vec3 c){
  c=max(vec3(0.),c);
  vec3 mapped=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
  // Shared highlight roll-off and restrained chroma for stone, pottery, metal and vegetation.
  mapped=mix(vec3(dot(mapped,vec3(.2126,.7152,.0722))),mapped,.94);
  return pow(mapped,vec3(.45455));
}
`
export const fragment = /* glsl */ `
varying vec3 P,N,C;
varying vec2 surfaceUV;
varying vec3 chart;
uniform sampler2D albedo, soaked, details, depthMap, mirror, contactMap;
uniform highp sampler2DArray coatMaps, coatMasks, placedMaps;
uniform highp sampler2D coatTable;
uniform bool showCoats;
uniform vec4 floorRect;
uniform bool paving, translucent, windowPane, glowing, localUV;
uniform mat4 lightVP, reflectedVP;
uniform float extent, wet, clockTime;
uniform int channel;
uniform bool reflecting;
${sky}
float shadow(vec3 n) {
  vec3 q=(lightVP*vec4(P+n*.007,1.)).xyz*.5+.5;
  if(any(greaterThan(abs(q.xy-.5),vec2(.5))))return 1.;
  float s=0.;
  for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
    s+=smoothstep(-.00035,.00035,texture2D(depthMap,q.xy+vec2(float(i),float(j))*.00065).x-q.z+.00044);
  }
  return s/9.;
}
vec2 ripples(vec2 uv){
  vec2 cell=floor(uv), p=fract(uv)-.5;
  float a=hash(cell),t=fract(clockTime*1.66+a);
  p+=.4*(vec2(a,hash(cell+14.))-.5);
  float d=length(p)-t*.305;
  return p*(cos(164.*d)*exp(-76.*abs(d)))*(1.-t)*rain;
}
void main(){
  vec3 view=normalize(cameraPosition-P);
  vec3 n=normalize(N);
  if(dot(n,view)<0.)n=-n;
  vec3 axis=abs(n.y)>.7?vec3(0,0,-1):vec3(0,1,0);
  vec3 x=normalize(cross(axis,n)),y=normalize(cross(n,x));
  vec2 uv=vec2(dot(P,x),dot(P,y))/extent;
  if(localUV) {
    uv=surfaceUV/extent;
    // The normal map follows the board, branch or turned pot even when the object rotates.
    vec2 du=dFdx(uv),dv=dFdy(uv);
    vec3 dp=dFdx(P),dq=dFdy(P);
    float signUV=sign(du.x*dv.y-du.y*dv.x);
    vec3 tangent=(dp*dv.y-dq*du.y)*signUV;
    vec3 across=(dq*du.x-dp*dv.x)*signUV;
    tangent-=n*dot(n,tangent);
    if(dot(tangent,tangent)>1.e-22){
      x=normalize(tangent);
      y=cross(n,x);
      if(dot(y,across)<0.)y=-y;
    }
  }
  float macro=noise(P.xz*1.17+P.y*.26);
  float water=wet*clamp(.95+.32*(macro-.5),.0,1.);
  float pond=0.;
  if(paving) {
    pond=smoothstep(.35,.55,macro*.74+noise(P.zx*4.8)*.26-.75+wet*.84)*wet;
    uv+=.89*floor(P.xz*vec2(1.3158,2.)+.001);
  }
  vec4 dry=texture2D(albedo,uv);
  vec4 a=mix(dry,texture2D(soaked,uv),water);
  vec4 t=texture2D(details,uv);
  int objectId=int(chart.z+.5);
  vec4 address=texelFetch(coatTable,ivec2(objectId%${tableWidth},objectId/${tableWidth}),0);
  vec2 dU=dFdx(uv),dV=dFdy(uv);
  if(address.z>0.){
    int row=int(address.z);
    vec3 page=texelFetch(coatTable,ivec2(row%${tableWidth},row/${tableWidth}),0).xyz;
    vec2 scale=vec2(extent)/page.yz;
    vec2 at=uv*scale;
    vec2 dx=dU*scale,dy=dV*scale;
    dry=textureGrad(placedMaps,vec3(at,page.x),dx,dy);
    a=mix(dry,textureGrad(placedMaps,vec3(at,page.x+1.),dx,dy),water);
    t=textureGrad(placedMaps,vec3(at,page.x+2.),dx,dy);
  }
  vec3 pigment=pow(a.rgb,vec3(2.2))*C;
  float rough=clamp(a.w,.12,.97), metal=t.z;
  vec2 slope=2.*t.xy-1.;
  vec3 F0=mix(vec3(.042),pigment,metal);
  vec3 diffuse=pigment*(1.-metal);
  // One local chart per part, even when several thousand parts share a mesh.
  // Zero coverage is an exact identity. All channels feed the same lighting,
  // channel inspection, night, reflection and live-edit paths.
  if(showCoats) {
    int first=int(address.x), count=int(address.y);
    vec2 grain=vec2(P.x+.72*P.z,P.y-.66*P.z+.13*P.x)/${coatExtent};
    vec2 dx=dFdx(grain),dy=dFdy(grain);
    vec2 mx=dFdx(chart.xy),my=dFdy(chart.xy);
    for(int i=0;i<count;i++){
      int row=first+i;
      vec4 op=texelFetch(coatTable,ivec2(row%${tableWidth},row/${tableWidth}),0);
      float coverage=textureGrad(coatMasks,vec3(chart.xy,op.x),mx,my).r;
      if(coverage*op.z<=0.) continue;
      float start=3.*op.y;
      vec4 detail=textureGrad(coatMaps,vec3(grain,start+2.),dx,dy);
      // Break up brush boundaries with the same relief that supplies the
      // pores, runnels and grain. Full contact remains full, bare areas bare.
      float grainMask=clamp(coverage+3.6*coverage*(1.-coverage)*(detail.a-.5),0.,1.);
      float weight=op.z*grainMask;
      vec4 paint=mix(textureGrad(coatMaps,vec3(grain,start),dx,dy),
                     textureGrad(coatMaps,vec3(grain,start+1.),dx,dy),water);
      // Mix the two optical responses, not the product of interpolated
      // pigment and metalness: partial corrosion must not brighten brass.
      vec3 top=pow(paint.rgb,vec3(2.2))*mix(C,vec3(1.),.42);
      pigment=mix(pigment,top,weight);
      diffuse=mix(diffuse,top*(1.-detail.z),weight);
      F0=mix(F0,mix(vec3(.042),top,detail.z),weight);
      float r=clamp(paint.w,.12,.97);
      rough=sqrt(sqrt(mix(rough*rough*rough*rough,r*r*r*r,weight)));
      slope=mix(slope,op.w*slope+(detail.xy*2.-1.),weight);
    }
  }
  vec3 b=normalize(n*(sqrt(max(.18,1.-dot(slope,slope))))+x*slope.x+y*slope.y);
  if(channel==1){gl_FragColor=vec4(pow(max(vec3(0.),pigment),vec3(.4545)),1.);return;}
  if(channel==2){gl_FragColor=vec4(b*.5+.5,1.);return;}
  if(channel==3){gl_FragColor=vec4(vec3(rough),1.);return;}
  float nv=max(.01,dot(b,view));
  float nl=max(.0,dot(b,sun));
  vec3 h=normalize(sun+view);
  float nh=max(.0,dot(b,h)),vh=max(.0,dot(view,h));
  float alpha=rough*rough;
  float D=alpha*alpha/max(.00001,3.14159*pow(nh*nh*(alpha*alpha-1.)+1.,2.));
  float k=(rough+1.)*(rough+1.)*.125;
  float vis=.25/(mix(nv,1.,k)*mix(nl,1.,k));
  vec3 F=F0+(1.-F0)*pow(1.-min(1.,vh),5.);
  float s=shadow(n);
  float wall=min(7.5-abs(P.x),min(P.z+6.,7.-P.z));
  float ao=.63+.37*smoothstep(0.,.66, min(max(P.y,0.)+abs(n.y),wall+1.-abs(n.y)));
  float contact=paving?texture2D(contactMap,(P.xz-floorRect.xy)/floorRect.zw).r:1.;
  if(paving)ao*=.45+.55*smoothstep(.02,1.1,wall);
  float edge=mix(.8,1.06,smoothstep(0.,3.2,P.y));
  vec3 fill=mix(vec3(.37,.45,.54),vec3(.65,.77,.92),b.y*.5+.5);
  fill+=vec3(.15,.072,.025)*(1.-b.y);
  fill*=mix(1.,.17,night);
  vec3 direct=vec3(2.43,1.94,1.46)*s*nl*(1.-night*.94)*(1.-rain*.52);
  vec3 lit=(diffuse*(.95*direct+fill*ao*edge)+direct*F*D*vis);
  vec3 bounce=reflect(-view,b);
  vec3 ambientSpec=mix(vec3(.175,.139,.112),vec3(.62,.75,.94),smoothstep(-.16,.66,bounce.y));
  ambientSpec*=mix(1.,.2,night);
  lit+=ambientSpec*(F0+(.73-F0)*pow(1.-min(1.,nv),5.))*(1.-.68*rough)*ao;
  if(glowing)lit+=pigment*(1.2+night*3.5);
  if(windowPane){
    float upper=step(4.85,P.y);
    vec2 room=floor((P.xz-vec2(0.,.5))/4.3+.5);
    float windowLight=smoothstep(.16,.8,hash(room+upper*13.9));
    float glow=1.-smoothstep(.3,2.3,abs(P.y-mix(1.86,6.3,upper)));
    float glasslight=(.28+.72*windowLight)*(.26+.74*glow)*(.79+.31*noise(P.xz*1.23+P.y*.48));
    lit+=mix(vec3(.015,.034,.052),vec3(.62,.30,.085),glasslight*(.15+.85*night));
    lit+=air(bounce)*.25*smoothstep(.09,.6,bounce.y);
  }
  if(translucent)lit+=pigment*max(.0,dot(-n,sun))*(.22+s*.56)*(1.-night);
  // Low lanterns along the north and south wings.
  float d=length(vec3(min(abs(abs(P.x)-2.05),abs(abs(P.x)-6.57)),P.y-1.94,min(abs(P.z+5.51),abs(P.z-6.51))));
  d=min(d,length(vec3(abs(P.x)-7.,P.y-1.94,abs(P.z-.5)-2.04)));
  lit+=vec3(1.,.422,.105)*(.26+pigment)*(.095+night*1.95)/(.58+d*d*d);
  lit*=paving ? contact : mix(.52,1.,smoothstep(-.01,.18,P.y));
  if(paving&&!reflecting&&wet>.001){
    vec4 q=reflectedVP*vec4(P.x,0.,P.z,1.);
    vec2 st=.5+.5*q.xy/q.w;
    vec2 wave=ripples(P.xz*3.1)+ripples(P.zx*2.3+3.6);
    st+=clamp(b.xz,vec2(-.4),vec2(.4))*(.036-pond*.03)+wave*.11+vec2(macro-.5)*.014;
    vec3 r=texture2D(mirror,st).rgb;
    float m=.002+.007*(1.-pond);
    r=(2.*r+texture2D(mirror,st+vec2(m,m)).rgb+texture2D(mirror,st-vec2(m,m)).rgb+texture2D(mirror,st+vec2(-m,m)).rgb+texture2D(mirror,st+vec2(m,-m)).rgb)/6.;
    float fresnel=pow(1.-clamp(view.y,0.,1.),3.);
    float refl=((.075+.42*fresnel)*water+.38*pond)*contact;
    lit=mix(lit,pow(r,vec3(2.2))*.86,clamp(refl,0.,.87));
  }
  lit=mix(lit,vec3(.42,.48,.53)*(1.-night*.75),smoothstep(3.,29.,distance(P,cameraPosition))*(.23+.29*rain));
  gl_FragColor=vec4(film(lit),1.);
}`
