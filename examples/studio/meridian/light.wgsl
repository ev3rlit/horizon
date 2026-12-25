struct Scene {
 eye:vec4f, right:vec4f, up:vec4f, forward:vec4f, sun:vec4f,
 center:vec4f, receiver:array<vec4f,80>,
 prevEye:vec4f, prevRight:vec4f, prevUp:vec4f, prevForward:vec4f,
 jitter:vec4f, settings:vec4f,
 lightRight:vec4f, lightUp:vec4f, windows:array<vec4f,5>, probes:array<vec4f,7>, gait:vec4f, axes:vec4f, bend:vec4f
}
@group(0) @binding(0) var<uniform> s:Scene;
@group(0) @binding(1) var field:texture_2d<f32>;
@group(0) @binding(2) var linearRepeat:sampler;
@group(0) @binding(3) var shadows:texture_depth_2d_array;
@group(0) @binding(4) var compare:sampler_comparison;
@group(0) @binding(5) var stencil:texture_2d<f32>;
@group(0) @binding(6) var sand:texture_2d<f32>;
@group(0) @binding(25) var saltCrust:texture_2d<f32>;
@group(0) @binding(26) var skyMask:texture_2d<f32>;
@group(0) @binding(7) var sandFilter:sampler;
@group(0) @binding(8) var weather:texture_2d<f32>;
@group(0) @binding(14) var radianceProbes:texture_cube_array<f32>;
const Y=vec3f(0,1,0);
const haze=vec3f(.252,.416,.448);
// Cosine-convolve the local HDR captures. Six irradiance lobes per probe
// are enough to keep the colour of light from above, below and either side.
// Do not include the solar core here; direct sunlight has its own pass.
@group(0) @binding(15) var<storage,read> irradiance:array<vec4f,42>;
@group(0) @binding(16) var<storage,read_write> integrated:array<vec4f,42>;
@compute @workgroup_size(42) fn integrate(@builtin(local_invocation_index) i:u32){
 let direction=array<vec3f,6>(vec3f(1.,0.,0.),vec3f(-1.,0.,0.),Y,-Y,vec3f(0.,0.,1.),vec3f(0.,0.,-1.));
 let axis=direction[i%6u];
 var sum=vec3f(0.);
 var weight=0.;
 for(var j=0;j<192;j++){
   let z=1.-(f32(j)+.5)/96.;
   let r=sqrt(max(.0,1.-z*z));
   let a=f32(j)*2.39996323;
   let ray=vec3f(r*cos(a),z,r*sin(a));
   let cosine=max(0.,dot(axis,ray));
   let L=textureSampleLevel(radianceProbes,linearRepeat,ray,i/6u,0.).rgb;
   sum+=min(L,vec3f(.97))*cosine;
   weight+=cosine;
 }
 integrated[i]=vec4f(sum/weight,1.);
}
fn localIrradiance(p:vec3f,n:vec3f,ambient:vec3f)->vec3f{
 if s.settings.z>0.||s.settings.w<7.{return ambient;}
 let extent=length(p-vec3f(22.,7.,56.));
 if extent>81.{return ambient;}
 let side=select(vec3u(1,3,5),vec3u(0,2,4),n>vec3f(0.));
 var result=vec3f(0.);
 var total=0.;
 for(var j=0u;j<7u;j++){
   let delta=p-s.probes[j].xyz;
   let d2=dot(delta,delta);
   let falloff=1./(d2+11.);
   let weight=falloff*falloff;
   let lookup=vec3u(j*6u)+side;
   let environment=irradiance[lookup.x].rgb*n.x*n.x+irradiance[lookup.y].rgb*n.y*n.y+irradiance[lookup.z].rgb*n.z*n.z;
   result+=environment*weight;
   total+=weight;
 }
 let bounce=result/max(1e-9,total);
 let influence=.539*(1.-smoothstep(19.,71.,extent));
 return mix(ambient,bounce*1.135,influence);
}
fn sat(x:f32)->f32{return clamp(x,0.,1.);}
fn noise(p:vec2f)->f32{return textureSampleLevel(field,linearRepeat,(p+.5)/512.,0.).r;}
fn fb(p:vec2f)->f32{
 let m=mat2x2f(1.73,1.21,-1.21,1.73);
 let q=m*p;
 return noise(p)*.52+noise(q)*.26+noise(m*q)*.14+noise(m*m*q)*.08;
}
fn film(c:vec3f,p:vec2f)->vec4f{
 let v=max(c,vec3f(0.));
 let a=v*(2.51*v+.03)/(v*(2.43*v+.59)+.14);
 let grain=noise(floor(p))-.5;
 return vec4f(pow(a,vec3f(.48))+grain*.0085,1);
}
fn headPose(offset:vec3f)->vec3f{
 let t=s.eye.w;
 let reading=smoothstep(.43,.91,sin(t*.352-.94));
 let yaw=-.045+.068*sin(t*.7)+.55*reading;
 let pitch=-.27+.042*sin(t*.945)-.062*cos(t*.35)+reading*.563;
 let right=vec3f(.6,0.,-.8);
 let q=offset*cos(pitch)+cross(right,offset)*sin(pitch)+right*dot(right,offset)*(1.-cos(pitch));
 let horiz=mat2x2f(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*q.xz;
 return vec3f(horiz.x,q.y,horiz.y);
}
// Pivot both forearms and the instrument together. The operator lowers
// it when checking the array. Their grip stays fixed on both edges.
fn recorderPose(offset:vec3f)->vec3f{
 let t=s.eye.w;
 let raised=smoothstep(.43,.91,sin(t*.352-.84));
 let pitch=.103-.181*raised+.018*sin(1.52*t+.7);
 let axis=vec3f(.6,0.,-.8);
 return offset*cos(pitch)+cross(axis,offset)*sin(pitch)+axis*dot(axis,offset)*(1.-cos(pitch));
}
fn moving(p:vec3f,m:f32)->vec3f{
 if m>=300. && m<400. {
   let side=sign(p.x);
   let upper=sat((1.345-p.y)/.548);
   let lower=sat((.938-p.y)/.767);
   let step=select(select(0.,lower,m==301.),-.71*upper,m==302.);
   let lifted=max(0.,side*s.gait.z)*select(0.,lower,m==301.);
   let front=vec3f(-s.right.z,0.,s.right.x);
   let stride=side*step*s.gait.xy;
   let knee=lifted*3.6*(1.-lower);
   let bob=(s.eye.y-s.gait.w-1.68)*sat((p.y-.28)*1.52);
   let origin=vec3f(s.eye.x,s.gait.w,s.eye.z);
   return origin+s.right.xyz*(p.x+stride.x)+Y*(p.y+lifted+bob)+front*(p.z+stride.y+knee);
 }
 if m>=100.{
   let neck=vec3f(8.22,1.504,42.181);
   let shift=.0049*sin(s.eye.w*1.6)+.0015*cos(s.eye.w*2.74);
   let rise=vec3f(-.52*shift,shift,-.36*shift)*smoothstep(.93,1.4,p.y);
   if m>=400. {
     let pivot=vec3f(8.12,1.069,42.12);
     return pivot+recorderPose(p-pivot)+rise;
   }
   if m>=200. {return neck+headPose(p-neck)+rise;}
   return p+rise;
 }
 if m!=9.{return p;}
 let a=s.eye.w*.024;
 let q=mat2x2f(cos(a),sin(a),-sin(a),cos(a))*(p.xz-vec2f(64,94));
 let height=p.y*(s.settings.x-tan(s.receiver[0].w)*20.*q.y/max(.01,length(q)))/33.66;
 return vec3f(q.x+64,height,q.y+94);
}
fn lightPosition(p:vec3f)->vec3f{
 return vec3f(dot(s.lightRight.xyz,p),dot(s.lightUp.xyz,p),dot(s.sun.xyz,p));
}
fn projection(p:vec3f,window:vec4f)->vec3f{
 return vec3f((p.xy-window.xy)*2./window.z,.5-(p.z-window.w)/8800.);
}
struct Windrow { placement:vec4f, scale:vec4f }
@group(0) @binding(27) var<storage,read> windrows:array<Windrow>;
@group(0) @binding(28) var<storage,read> lowSurface:array<vec4f>;
fn rotateBank(xz:vec2f,wind:vec2f)->vec2f{
 return mat2x2f(wind,vec2f(-wind.y,wind.x))*xz;
}
fn bankFade(bank:Windrow)->f32{
 return smoothstep(34.,81.,length(bank.placement.xy-s.eye.xz));
}
fn bankVertex(p:vec3f,bank:Windrow,index:u32)->vec3f{
 let xz=bank.placement.xy+rotateBank(p.xz*bank.scale.xz,bank.placement.zw);
 let range=length(xz-s.eye.xz);
 let fade=bankFade(bank);
 let height=mix(p.y,lowSurface[index].w,fade);
 var level=height*bank.scale.y;
 if fade<1. {level+=shapedSalt(xz,saltBands(range),range)*(1.-fade);}
 return vec3f(xz.x,mix(level,-.11,smoothstep(415.,616.,range)),xz.y);
}
// Only loose ground follows the contact field. The large plain is a shadow
// receiver, while banks and raised deposits also cast displaced shadows.
fn looseGround(m:f32)->bool{
 return m==0.||m==8.||m==97.||m==98.;
}
@vertex fn shadow(@location(0) p:vec3f,@location(2)m:f32,@builtin(instance_index) instance:u32,@builtin(vertex_index) index:u32)->@builtin(position) vec4f{
 var q=moving(p,m);
 var layer=instance;
 if m==97. {
   let bank=windrows[instance];
   q=bankVertex(p,bank,index);
   layer=u32(bank.scale.w);
 }
 if m==98. {
   let r=length(q.xz-s.eye.xz);
   q.y=mix(q.y+shapedSalt(q.xz,saltBands(r),r),-.056,smoothstep(146.,256.,r));
 }
 if looseGround(m){q.y+=deformationAt(q.xz).x;}
 return vec4f(projection(lightPosition(q),s.windows[layer]),1.);
}
// Match filter width to blocker separation. Nearby rungs and tyres have
// contact-hard shadows. Only distant blockers have a broad penumbra.
fn sunlight(p:vec3f,n:vec3f)->f32{
 let pos=lightPosition(p);
 let norm=lightPosition(n);
 let inverse=1./f32(textureDimensions(shadows).x);
 var amount=0.;
 var remaining=1.;
 for(var j=0;j<5;j++){
   let win=s.windows[j];
   let texel=win.z*inverse;
   let bias=norm*(1.37-.84*sat(norm.z))+vec3f(0.,0.,.49);
   let q=projection(pos+texel*bias,win);
   let weight=1.-smoothstep(.828,.989,max(abs(q.x),abs(q.y)));
   if weight<=0.{continue;}
   let uv=q.xy*vec2f(.5,-.5)+.5;
   var a=textureSampleCompareLevel(shadows,compare,uv,j,q.z);
   if j<4||n.y>.89{
    let blocker=textureLoad(shadows,vec2i(uv/inverse),j,0);
    let width=clamp((q.z-blocker)*8800.*.005/texel,.53,2.25);
    let offset=vec2f(.898,.416)*width*inverse;
    let ortho=vec2f(-offset.y,offset.x);
    let slope=vec2f(norm.x,-norm.y)*win.z/(8800.*max(.147,norm.z));
    let b=dot(offset,slope);
    let c=dot(ortho,slope);
    a=a*.28+.18*(
      textureSampleCompareLevel(shadows,compare,uv+offset,j,q.z+b)+
      textureSampleCompareLevel(shadows,compare,uv-offset,j,q.z-b)+
      textureSampleCompareLevel(shadows,compare,uv+ortho,j,q.z+c)+
      textureSampleCompareLevel(shadows,compare,uv-ortho,j,q.z-c));
   }
   amount+=remaining*weight*a;
   remaining*=1.-weight;
   if remaining<.001{break;}
 }
 return amount+remaining;
}
// A nearby receiver can be in the shadow of an antenna hundreds of metres
// away. Estimate solar occlusion at that scale in the 780 m window. Using
// the fine map alone would leave a razor edge on the ground near the eye.
fn groundShadow(p:vec3f,fine:f32)->f32{
 let w=s.windows[3];
 let q=projection(lightPosition(p+Y*.16),w);
 if max(abs(q.x),abs(q.y))>.86{return fine;}
 let uv=q.xy*vec2f(.5,-.5)+.5;
 let dims=f32(textureDimensions(shadows).x);
 let slope=w.z/8800.*s.lightUp.y/s.sun.y;
 var separation=0.;
 for(var i=0;i<4;i++){
   let shift=(vec2f(f32(i&1),f32(i>>1))*2.-1.)*1.95/dims;
   let nearest=textureLoad(shadows,vec2i((uv+shift)*dims),3,0);
   separation=max(separation,(q.z-shift.y*slope-nearest)*8800.);
 }
 let penumbra=smoothstep(45.,143.,separation);
 if penumbra<=.001{return fine;}
 let radius=clamp(separation*.00146,.137,.428)/w.z;
 var light=0.;
 for(var j=0;j<12;j++){
   let a=f32(j)*2.399963;
   let delta=vec2f(cos(a),sin(a))*radius*sqrt((f32(j)+.5)/12.);
   light+=textureSampleCompareLevel(shadows,compare,uv+delta,3,q.z-delta.y*slope);
 }
 return mix(fine,light/12.,penumbra);
}
// Aeolian corrugations. Long shallow ridges run across the prevailing wind.
// Restrict high frequencies to the fine lattice and flatten under foundations.
fn saltLevel(q:vec2f,fade:vec3f)->f32{
 let warp=noise(q*vec2f(.26,.36));
 let meander=noise(q*vec2f(.117,.332)+warp*.22);
 let raw=noise(q*vec2f(.039,.192)+meander*.31);
 let linear=noise(q*vec2f(.22,.678)+warp*.579);
 let phase=vec2f(.546*q.x,2.83*q.y+.32*q.x)+warp*.76+linear*.52;
 let crest=noise(phase);
 let flake=noise(phase*1.88+meander);
 let ridges=smoothstep(.517,.87,crest*.79+flake*.21);
 let long=(raw-.51)*.132+(meander-.51)*.096;
 let gentle=(linear-.51)*.035+.029*smoothstep(.63,.81,linear);
 return long*fade.x+gentle*fade.y+(.025*ridges+.008*(flake-.5))*fade.z;
}
// xy = outward normal, z = signed distance to the centreline and w =
// length travelled on the tangent. The curve meets the parked truck and
// the incoming straight with a continuous normal (see tyre.ts).
fn reverseTurn(p:vec2f)->vec4f{
 let q=p-s.bend.xy;
 let forward=s.axes.zw;
 let out=vec2f(-forward.y,forward.x);
 let along=dot(q,forward);
 if q.y<=0.&&q.x>0.{return vec4f(0.,-1.,-q.y-s.bend.z,q.x);}
 if q.y>0.&&along>0.{return vec4f(out,dot(q,out)-s.bend.z,-along);}
 let radius=length(q);
 return vec4f(q/max(radius,.0001),radius-s.bend.z,0.);
}
fn roadWear(along:f32)->f32{
 return smoothstep(-11.85,-10.53,along)*(1.-smoothstep(26.,71.,along));
}
// Use the same full-height field for the surface and its footprint.
// Central differences avoid lighting discontinuities at LOD boundaries.
fn shapedSalt(q:vec2f,fade:vec3f,r:f32)->f32{
 let road=reverseTurn(q);
 let flank=abs(road.z)-s.bend.w;
 let b=smoothstep(.16,.348,abs(flank));
 let border=exp(-pow(abs(flank-.316)*10.,2.));
 let track=roadWear(road.w)*(1.-smoothstep(20.,59.,r));
 let sit=smoothstep(4.6,7.5,length(q-vec2f(3,43)))*smoothstep(.48,1.,length(q-vec2f(8.24,42.21)));
 let base=smoothstep(2.39,3.37,length(max(abs(q-vec2f(14.82,43.6))-vec2f(1.48,.43),vec2f(0.))));
 let salt=base*sit*smoothstep(34.,42.,length(q-vec2f(64,94)));
 let level=saltLevel(q,fade);
 return (mix(level,level*.27-.042,track*(1.-b))+.021*border*track)*salt;
}
struct SaltVertex{p:vec3f,n:vec3f}
fn saltBands(r:f32)->vec3f{
 return vec3f(1.)-smoothstep(vec3f(54.,16.,3.),vec3f(144.,38.,8.7),vec3f(r));
}
fn saltSurface(q:vec2f)->SaltVertex{
 let r=length(q-s.eye.xz);
 if r>=157.||s.settings.z>0.{return SaltVertex(vec3f(q.x,0.,q.y),Y);}
 let fade=saltBands(r);
 let spacing=max(.056,.012*r);
 let dx=vec2f(spacing,0.);
 let dz=dx.yx;
 let gx=shapedSalt(q-dx,fade,r)-shapedSalt(q+dx,fade,r);
 let gz=shapedSalt(q-dz,fade,r)-shapedSalt(q+dz,fade,r);
 let normal=normalize(vec3f(gx,2.46*spacing,gz));
 let level=shapedSalt(q,fade,r);
 return SaltVertex(vec3f(q.x,level,q.y),normal);
}
// Diffuse transfer from the illuminated plain. Integrate over solid angle in
// the lower hemisphere. Geometry is static, but light and occlusion are not.
struct IncidentSample { p: vec4f, n: vec4f }
@group(0) @binding(17) var<storage, read> surfacePoints: array<IncidentSample>;
@group(0) @binding(18) var<storage, read> hemisphere: array<vec4f,256>;
@group(0) @binding(19) var<storage, read_write> transfer: array<vec2f>;
@group(0) @binding(20) var<storage, read> reflectedSalt: array<vec2f>;
@group(0) @binding(21) var<storage, read> pointIndex: array<u32>;

fn saltExposure(plane: vec3f)->f32{
 let near=s.windows[3];
 let pos=lightPosition(plane);
 let q=projection(pos,near);
 let weight=1.-smoothstep(.72,.98,max(abs(q.x),abs(q.y)));
 let coarse=projection(pos,s.windows[4]);
 let dims=vec2f(textureDimensions(shadows));
 var sun=.84;
 if max(abs(coarse.x),abs(coarse.y))<1. {
   let texel=vec2i((coarse.xy*vec2f(.5,-.5)+.5)*dims);
   let z=textureLoad(shadows,texel,4,0);
   sun=smoothstep(-3.,3.,(z-coarse.z)*8800.);
 }
 if weight>0. {
   let texel=vec2i((q.xy*vec2f(.5,-.5)+.5)*dims);
   let z=textureLoad(shadows,texel,3,0);
   sun=mix(sun,smoothstep(-.76,.76,(z-q.z)*8800.),weight);
 }
 return sun;
}
@compute @workgroup_size(64) fn groundTransfer(@builtin(global_invocation_id) id: vec3u) {
 if id.x>=arrayLength(&surfacePoints){return;}
 let sample=surfacePoints[id.x];
 let p=sample.p.xyz;
 let origin=p.xz-s.receiver[0].xy;
 var sum=vec2f(0.);
 for(var j=0u;j<256u;j++) {
   let ray=hemisphere[j];
   let cosine=dot(ray.xyz,sample.n.xyz);
   if cosine<.0001{continue;}
   let lengthToSalt=max(0.,p.y)*ray.w;
   let offset=ray.xz*lengthToSalt;
   let hit=p.xz+offset;
   let k=sat(-dot(origin,offset)/max(.0001,dot(offset,offset)));
   let radius=30.27-.291*min(35.,p.y*(1.-k));
   let clearance=length(origin+k*offset)-radius;
   let visible=select(smoothstep(-1.7,1.7,clearance),1.,k<.00001);
   let solidAngle=cosine*visible*exp(-lengthToSalt*.00042);
   if solidAngle<.001{continue;}
   let direct=saltExposure(vec3f(hit.x,.14,hit.y));
   sum+=vec2f(solidAngle,solidAngle*direct);
 }
 transfer[id.x]=sum*(2./256.);
}
@group(0) @binding(22) var<storage, read> panels: array<IncidentSample>;
@group(0) @binding(23) var groundField: texture_storage_2d<rgba16float,write>;
@group(0) @binding(24) var oxideReturn: texture_2d<f32>;
const contactExtent=320.;
// Estimate the irradiance returned from the oxide to a horizontal receiver.
// Each patch subtends A cos(theta) / r^2 steradians, attenuated at grazing
// angles and by the tapered support. Limit the near field using the area
// of the patch so that a single surface cannot fill more than a hemisphere.
@compute @workgroup_size(8,8) fn shellTransfer(@builtin(global_invocation_id) id: vec3u) {
 let uv=(vec2f(id.xy)+.5)/vec2f(textureDimensions(groundField));
 let q=(uv-.5)*contactExtent;
 let station=s.receiver[0].xy;
 let ground=q+station;
 var irradiance=vec3f(0.);
 for(var j=0u;j<arrayLength(&panels);j++){
   let panel=panels[j];
   let r=panel.p.xz-ground;
   let dst=vec3f(r.x,panel.p.y,r.y);
   let r2=dot(dst,dst);
   let projected=max(0.,-dot(panel.n.xyz,dst))*max(0.,dst.y);
   if projected<.001{continue;}
   let k=sat(-dot(q,r)/max(.00001,dot(r,r)));
   let clearance=length(q+r*k)-30.27+.291*min(35.,k*dst.y);
   let visible=select(smoothstep(-1.5,1.5,clearance),1.,k>.998);
   let area=panel.p.w;
   let weight=visible*projected*area/(r2*(3.14159*r2+area));
   let energy=reflectedSalt[u32(panel.n.w)];
   let ambient=vec3f(.05,.101,.14)*energy.x;
   let incidence=dot(s.sun.xyz,panel.n.xyz);
   let direct=max(0.,incidence)*saltExposure(panel.p.xyz+panel.n.xyz*.48);
   let sun=vec3f(1.68,1.425,1.115)*(energy.y*s.sun.y+direct);
   let paint=select(vec3f(.474,.111,.074),vec3f(.68,.156,.066),panel.n.y>=0.);
   irradiance+=weight*paint*(ambient+sun);
 }
 textureStore(groundField,vec2i(id.xy),vec4f(irradiance,1.));
}

struct Out{@builtin(position) clip:vec4f,@location(0) p:vec3f,@location(1) n:vec3f,@location(2) @interpolate(flat) m:f32,@location(3) bounced:vec4f}
@vertex fn world(@builtin(vertex_index) index:u32,@builtin(instance_index) instance:u32,@location(0)p:vec3f,@location(1)n:vec3f,@location(2)m:f32)->Out{
 var q=moving(p,m);
 var normal=n;
 if m==0.{
   let step=exp2(vec2f(p.y%16.,floor(p.y/16.)))/32.;
   let salt=saltSurface(p.xz+round(s.eye.xz/step)*step);
   q=salt.p;
   normal=salt.n;
 }
 if m==98. {
   let salt=saltSurface(p.xz);
   q.y=mix(q.y+salt.p.y,-.056,smoothstep(146.,256.,length(q.xz-s.eye.xz)));
   normal=normalize(salt.n+(n-Y)*smoothstep(.001,.027,p.y));
 }
 if m==97. {
   let bank=windrows[instance];
   q=bankVertex(p,bank,index);
   let u=mix(n,lowSurface[index].xyz,bankFade(bank))/bank.scale.xyz;
   let dxz=rotateBank(u.xz,bank.placement.zw);
   let fall=1.-smoothstep(415.,616.,length(q.xz-s.eye.xz));
   normal=normalize(vec3f(dxz.x*fall,u.y,dxz.y*fall));
   if length(q.xz-s.eye.xz)<32. {
     let substrate=saltSurface(q.xz);
     let weight=smoothstep(.003,.132,q.y-substrate.p.y);
     normal=normalize(mix(substrate.n,normal,weight));
   }
 }
 if looseGround(m){q.y+=deformationAt(q.xz).x;}
 let r=q-s.eye.xyz;
 if m>=400.{normal=recorderPose(n);}
 else if m>=200.{normal=headPose(n);}
 if m==9.{
  let a=s.eye.w*.024;
  let rotated=mat2x2f(cos(a),sin(a),-sin(a),cos(a))*n.xz;
  normal=vec3f(rotated.x,n.y,rotated.y);
 }
 let w=dot(r,s.forward.xyz);
 let ndc=vec2f(dot(r,s.right.xyz)/s.right.w,dot(r,s.up.xyz)/s.up.w);
 var reflected=vec4f(0.);
 if m==20. {reflected=vec4f(reflectedSalt[pointIndex[index-u32(s.jitter.z)]],0.,0.);}
 // The operator carries a cosine-weighted rest-pose occlusion per vertex.
 // Share this varying with the dish, which uses a disjoint material range.
 // Retain garment coordinates before posing. The negative group number
 // distinguishes the operator's surfaces from light-transfer samples.
 if m>=100. {
   let group=floor(m*.01);
   let rest=mat2x2f(.6,.8,-.8,.6)*(p.xz-vec2f(8.24,42.21));
   var uv=vec2f(rest.x-.28*rest.y,p.y+.36*rest.y);
   // Offset the projection behind the shell so a triangle on the back
   // never interpolates between opposite endpoints of an angular wrap.
   if group==2. {uv=vec2f(.205*atan2(rest.x-.008,.134-.45*rest.y),p.y-.29*rest.y);}
   reflected=vec4f(fract(m)*2.,-group,uv);
 }
 let material=select(floor(m)-100.*floor(m*.01),8.,m==98.);
 return Out(vec4f(ndc+s.jitter.xy*w,.045,w),q,normal,select(material,0.,m==97.),reflected);
}
// Two angular lobes for light scattered by the fine and coarse aerosols.
// The solar core follows the angular direction and is hidden by geometry.
fn forwardLobe(mu:f32,g:f32)->f32{
 let u=(1.-g)*(1.-g);
 let d=u/(u+2.*g*(1.-mu));
 return d*sqrt(d);
}
fn glow(d:vec3f)->vec3f{
 let g=sat(dot(d,s.sun.xyz));
 let aperture=smoothstep(.999951,.999967,g);
 let aureole=2.65*forwardLobe(g,.958)+.138*forwardLobe(g,.894);
 let forward=vec3f(1.,.724,.423)*aureole*smoothstep(.51,.892,g)*(.891+.109*s.sun.w);
 return vec3f(26.,20.,14.)*aperture+forward;
}
fn stripe(v:f32,w:f32,aa:f32)->f32{
 return (1.-smoothstep(w,w+aa,abs(fract(v+.5)-.5)))*w/(w+aa*.4);
}
// Intersect proxies behind the glass in a window-local frame. These rays are
// evaluated only on the panes, with room contents fixed in world space.
fn slab(p:vec3f,inv:vec3f,center:vec3f,extent:vec3f)->vec2f{
 let a=(center-p)*inv;
 let b=extent*abs(inv);
 let lo=a-b;
 let hi=a+b;
 return vec2f(max(lo.x,max(lo.y,lo.z)),min(hi.x,min(hi.y,hi.z)));
}
fn insideCabin(p:vec3f,d:vec3f,pixel:f32)->vec3f{
 let inv=1./(d+vec3f(1e-7));
 let wall=slab(p,inv,vec3f(15.,1.7,46.),vec3f(2.97,1.52,1.98));
 let q=p+d*wall.y;
 let wallUV=vec2f(q.x+q.z,q.y);
 let surface=.68+.29*noise(wallUV*4.5)+.13*noise(wallUV*28.);
 let beam=smoothstep(13.13,13.18,q.x)*(1.-smoothstep(14.08,14.22,q.x));
 let batten=1.-.62*stripe(wallUV.x*1.38,.024,pixel*1.2);
 let side=1.-smoothstep(.01,.042,abs(q.x-17.97));
 let slit=(1.-smoothstep(.49,.53,abs(q.y-2.23)))*(1.-smoothstep(.88,.93,abs(q.z-46.07)));
 let frame=1.-.83*stripe((q.z-46.07)*1.59,.015,pixel*2.);
 let glow=vec3f(.98,.59,.231);
 var radiance=vec3f(.054,.026,.015)*surface*batten;
 radiance+=glow*(.26*beam+.24*side*frame*slit)*surface;
 // Diffuse sunlight from the louvres, with the operator's station and
 // relay rack in front. Work in the original local frame of the cabin.
 let rear=1.-smoothstep(.001,.018,abs(q.z-47.98));
 let opening=abs(q.xy-vec2f(16.46,2.115));
 let seal=max(opening.x-.783,opening.y-.636);
 let slats=stripe((q.y-1.59)/.21,.107,pixel*4.76);
 let outside=mix(vec3f(.591,.612,.569),vec3f(.143,.327,.392),smoothstep(-.063,.32,d.y));
 let frameEdge=1.-smoothstep(.025,.061,seal);
 let backlight=mix(vec3f(.034,.021,.015),outside*(.894-.772*slats),1.-smoothstep(-.014,.0,seal));
 radiance=mix(radiance,backlight,rear*frameEdge);
 radiance+=vec3f(.113,.047,.019)*exp(-2.71*max(0.,seal))*rear;
 let ceiling=1.-smoothstep(.0,.026,abs(q.y-3.22));
 let tube=(1.-smoothstep(.041,.055,abs(q.x-15.1)))*(1.-smoothstep(.837,.879,abs(q.z-45.73)));
 radiance+=ceiling*tube*vec3f(1.22,.805,.436);
 var nearest=wall.y;
 let rack=slab(p,inv,vec3f(14.83,1.281,47.49),vec3f(.471,1.11,.376));
 if rack.x>0.&&rack.x<min(nearest,rack.y){
   nearest=rack.x;
   let face=p+d*nearest;
   let section=abs(face.x-14.83);
   let inlay=1.-smoothstep(.395,.417,section);
   let slots=stripe(face.y*4.78,.043,pixel*4.78);
   let plate=1.-smoothstep(.002,.019,abs(face.z-47.114));
   let lights=stripe(face.y*4.78-.34,.048,pixel*4.78)*stripe((face.x-14.59)*19.2,.138,pixel*18.);
   let status=.64+.26*sin(s.eye.w*2.+floor(face.y*4.78)*2.);
   radiance=mix(vec3f(.117,.076,.043),vec3f(.024,.019,.016)*(1.-.93*slots),inlay)*(.24+.76*plate);
   radiance+=vec3f(1.19,.428,.127)*plate*lights*status*inlay*(1.-smoothstep(14.7,14.78,face.x));
 }
 let consoleBox=slab(p,inv,vec3f(13.27,.67,45.69),vec3f(.94,.62,1.39));
 let display=slab(p,inv,vec3f(13.08,1.54,45.412),vec3f(.136,.25,.42));
 let seat=slab(p,inv,vec3f(14.621,1.16,45.5),vec3f(.17,.47,.364));
 if seat.x>0.&&seat.x<min(seat.y,nearest){nearest=seat.x;radiance=vec3f(.014,.014,.011);}
 if consoleBox.x>0.&&consoleBox.x<min(consoleBox.y,nearest){
   nearest=consoleBox.x;
   let face=p+d*nearest;
   let rim=smoothstep(1.214,1.26,face.y);
   let lip=1.-smoothstep(.0,.019,abs(face.y-1.218));
   radiance=mix(vec3f(.036,.027,.012),vec3f(.139,.065,.029),rim)*(1.-.77*lip);
 }
 if display.x>0.&&display.x<min(display.y,nearest){
   let hit=p+display.x*d;
   radiance=vec3f(.004,.006,.009);
   radiance+=vec3f(.243,.102,.014)*stripe(hit.z*17.,.1,.08)*(1.-smoothstep(.004,.018,abs(hit.y-1.386)));
   let lens=abs(hit.zy-vec2f(45.412,1.566));
   let mask=(1.-smoothstep(.342,.364,lens.x))*(1.-smoothstep(.13,.151,lens.y));
   let readout=stripe(hit.y*28.,.147,pixel*28.)*smoothstep(.22,.77,noise(floor(hit.zy*vec2f(41.,28.))));
   radiance+=vec3f(.046,.125,.123)*mask*(.56+readout);
 }
 let slat=1.-.67*stripe((p.y-.04)*7.,.025,pixel*7.)*smoothstep(2.32,2.54,p.y);
 return radiance*slat;
}
fn insideCoach(p:vec3f,d:vec3f)->vec3f{
 let inv=1./(d+vec3f(1e-7));
 let cab=slab(p,inv,vec3f(-2.007,2.108,0.),vec3f(1.109,.708,1.119));
 let q=p+cab.y*d;
 var light=vec3f(.002,.005,.008);
 let gap=smoothstep(1.952,2.01,q.y)*(1.-smoothstep(2.684,2.79,q.y));
 let sky=mix(vec3f(.303,.409,.472),vec3f(.017,.078,.136),smoothstep(.0,.65,d.y));
 light+=sky*gap*(1.-smoothstep(-1.54,-1.38,q.x))*.15;
 for(var k=0;k<2;k++){
   let z=select(-.555,.555,k==1);
   let back=slab(p,inv,vec3f(-1.61,1.93,z),vec3f(.146,.42,.302));
   let headrest=slab(p,inv,vec3f(-1.62,2.467,z),vec3f(.087,.114,.181));
   if (back.x>0.&&back.x<back.y)||(headrest.x>0.&&headrest.x<headrest.y){
     light=vec3f(.003,.003,.005);
   }
 }
 let panel=slab(p,inv,vec3f(-2.765,1.969,0.),vec3f(.328,.093,.98));
 if panel.x>0.&&panel.x<panel.y {light=vec3f(.007,.009,.009);}
 // Framed rear glass and the shallow relief of the twin bucket seats.
 let rear=smoothstep(.0,.05,q.x+1.012);
 let pane=(1.-smoothstep(.164,.194,abs(q.y-2.395)))*(1.-smoothstep(.424,.457,abs(q.z)));
 light+=vec3f(.041,.075,.085)*rear*pane*(1.-stripe(q.z*6.1,.052,.081));
 if abs(d.x)>.55{
   let wheelDist=(-2.349-p.x)/d.x;
   let steering=length((p+wheelDist*d).yz-vec2f(2.173,-.538));
   if wheelDist>0.&&abs(steering-.19)<.028{light=vec3f(.004,.006,.007);}
 }
 return light;
}

// Only pixels at a tyre track need the angular field and tread detail.
// xy = displaced slope, z = albedo change and w = packed fraction.
fn wheelMark(uv:vec2f,grit:f32,mottled:f32,waves:f32,packing:f32,fineScan:vec3f,pixel:f32)->vec4f{
  let path=reverseTurn(uv);
  let trail=abs(path.z+(mottled-.5)*.06);
  let wheelRut=trail-s.bend.w;
  if abs(wheelRut)>.738||roadWear(path.w)==0.{return vec4f(0.);}
  // The outer tyre rolls further than the inner one. Compute arc length
  // separately so both lugs have their actual 11.58 cm pitch.
  let angle=atan2(-path.y,-path.x+.0000001)+atan2(s.axes.z,s.axes.w);
  let arc=angle*(s.bend.z+sign(path.z)*s.bend.w)+path.w;
  let dragged=noise(vec2f(trail*38.,arc*.39));
  let broken=.041*(waves-.5)+.016*(grit-.5)+.023*(fineScan.b-.5);
  let cover=fb(vec2f(arc*.416,trail*.897)+.411*packing);
  let scuff=roadWear(path.w)*(.266+.73*smoothstep(.224,.674,cover*.72+waves*.28));
  let tire=(1.-smoothstep(.163,.304,abs(wheelRut)+broken))*scuff;
  let crossSlope=wheelRut*sign(path.z);
  // Unwrap away from the travelled arc. Stagger the lug shoulders and
  // break the edges where a gust has partially refilled a groove.
  let shoulder=smoothstep(.082,.126,abs(crossSlope));
  let lugs=(arc+.002*(fineScan.b-.5))*54.24+abs(crossSlope)*17.9+1.2*shoulder*sign(crossSlope);
  let fidelity=(1.-smoothstep(.029,.175,pixel))*(.73+.27*waves);
  let pattern=(smoothstep(-.57,.26,cos(lugs))-.48)*fidelity*1.96;
  let raised=exp(-pow(abs(abs(crossSlope)-.096+broken*.32)*72.,2.));
  let stamp=sin(lugs)*fidelity*(.84+.16*raised);
  let lip=exp(-pow(abs(abs(wheelRut)-.31+broken)*13.8,2.))*scuff;
  let rutDirection=path.xy;
  let rimSlope=sin(crossSlope*13.4)*smoothstep(.079,.198,abs(crossSlope));
  let imprint=tire*(1.-smoothstep(.041,.19,pixel));
  let rutNormal=rutDirection*(-.097*tire*rimSlope+.096*lip*sign(crossSlope))+
       vec2f(-rutDirection.y,rutDirection.x)*.138*tire*stamp;
  let shade=.091*lip-.274*tire*(.67+.43*dragged+.31*pattern+.071*cos(wheelRut*156.))+.084*raised*imprint;
  return vec4f(rutNormal,shade,tire);
}
// The plain receives large-scale shadows. Resolve the horizon inside a
// footprint separately, where several tread grooves fit in one shadow texel.
fn imprintLight(q:vec2f,height:f32,light:vec3f)->f32{
 if height>=-.0004 {return 1.;}
 let horizontal=max(.001,length(light.xz));
 let dir=light.xz/horizontal;
 var horizon=0.;
 var reach=.011;
 for(var j=0;j<8;j++){
   let h=deformationAt(q+dir*reach).x;
   horizon=max(horizon,(h-height-.001)/reach);
   reach*=1.56;
 }
 let slope=light.y/horizontal;
 return 1.-smoothstep(slope-.11,slope+.27,horizon);
}
@fragment fn surface(i:Out)->@location(0) vec4f{
 let p=i.p;
 let suited=i.bounced.y<0.;
 let dist=distance(p,s.eye.xyz);
 let d=(p-s.eye.xyz)/dist;
 let t=s.eye.w;
 var n=normalize(i.n);
 let l=s.sun.xyz;
 let ground=i.m==0.||i.m==8.;
 let a=abs(n);
 let uv=select(select(select(p.xy,p.zy,a.x>a.z),p.xz,ground||a.y>.78),i.bounced.zw,suited);
 let du=dpdx(p.xz);let dv=dpdy(p.xz);

 let pixel=max(.0001,length(fwidth(uv)));
 let broad=fb(uv*.21);
 let grit=mix(noise(uv*37.),.5,smoothstep(.012,.15,pixel));
 let fine=mix(noise(uv*241.),.5,smoothstep(.002,.02,pixel));
 let mottled=fb(uv*4.);
 var albedo=vec3f(.679,.112,.034);
 var ao=1.;
 var spec=.035;
 var roughness=.56+.21*(mottled-.5);
 var emission=vec3f(0.);
 var dust=0.;var contact=1.;
 var localSun=1.;
 let global=p.xz-vec2f(64,94);
 let wallSector=fract((atan2(global.x,global.y)-s.center.x)/s.center.z);
 let setback=cos(s.center.z*.5)/cos((wallSector-.5)*s.center.z);
 let base=length(global)-31.*setback;
 let curved=i.m>=20.;
 let root=s.receiver[u32(clamp(i.m-20.,0.,79.))];
 let scale=root.z;
 let pivot=select(s.center.y*scale,s.settings.x,i.m==20.);
 let relative=p.xz-root.xy;
 let v=select(relative,mat2x2f(s.axes.x,s.axes.y,-s.axes.y,s.axes.x)*relative,root.w>0.&&i.m!=20.);
 // Keep the reinforced skirt in the rotating shell's frame. Its bottom
 // edge is below the pivot and must never pick up the support's UVs.
 let axisHeight=(p.y-pivot)*cos(root.w)+v.y*sin(root.w);
 let skirt=length(v)>24.18*scale&&axisHeight>=-2.2*scale;
 let isDish=axisHeight>=-.007||skirt;
 let local=vec2f(v.x,select(v.y,v.y*cos(root.w)-(p.y-pivot)*sin(root.w),isDish))/scale;
 let radial=length(local);
 let wallAngle=atan2(local.x,local.y);
 let wall=vec2f(wallAngle*26.,p.y);
 let bowl=curved&&select(p.y>67.*scale,isDish,root.w>0.);
 let wearUV=select(uv,select(wall,vec2f(wallAngle*58.,radial),bowl),curved&&p.y>4.);
 let wearDx=dpdx(wearUV);
 let wearDy=dpdy(wearUV);
 let truckAxes=mat2x2f(s.axes.z,-s.axes.w,s.axes.w,s.axes.z);
 let truck=truckAxes*(p.xz-vec2f(3,43));
 if ground {
  let wind=vec2f(t*1.32+sin(t*.41),t*.095+sin(t*.22)*2.);
  let waves=fb(uv*.69);
  let rot=mat2x2f(.8,-.6,.6,.8);

  let scanUV=p.xz+.28*vec2f(waves,broad);
  let fineScan=textureSampleGrad(sand,sandFilter,scanUV*.5,du*.5,dv*.5).rgb;
  let midScan=textureSampleGrad(sand,sandFilter,rot*scanUV*.16,rot*du*.16,rot*dv*.16).rgb;
  // The prevailing wind exposes a broken, firmer layer. Use a different
  // basis, rate and warp from the loose salt; bound the distant frequency
  // with the footprint of the pixel on the plane.
  let bed=mat2x2f(.337,.897,-.897,.337);
  let bedUV=bed*(uv+.34*vec2f(broad,waves))*.43;
  let hard=textureSampleGrad(saltCrust,sandFilter,bedUV,bed*du*.369,bed*dv*.369).rgb;
  let packing=fb(vec2f(.211*uv.x,.788*uv.y+.143*uv.x)+.448*waves);
  let exposed=smoothstep(.28,.79,.59*packing+.285*broad+.125*waves);
  let shelter=smoothstep(.4,.94,exposed);
  let driftCover=select(1.,.51,i.m==8.);
  let flakes=(.049+.61*exposed*exposed)*(1.-smoothstep(27.,102.,dist))*driftCover;
  let etched=transpose(bed)*((hard.rg-.5)*vec2f(.91,-.91));
  var slopeScan=((fineScan.rg-.5)*vec2f(.472,-.472)+transpose(rot)*((midScan.rg-.5)*vec2f(.307,-.307)))*(1.-.377*shelter)+etched*flakes;
  let phase=uv.y*34.+waves*12.+broad*13.+uv.x*2.;
  let ripples=(sin(phase)+.38*sin(2.*phase))*(1.-smoothstep(.02,.38,pixel));
  let layer=fb((uv-wind)*vec2f(.281,.53));
  dust=smoothstep(.53,.88,layer)*smoothstep(2.,39.,dist)*.053;
  let rut=wheelMark(uv,grit,mottled,waves,packing,fineScan,pixel);
  let tire=rut.w;
  slopeScan-=etched*flakes*tire*.81;
  // Sample the same displacement as the vertex pass at fragment resolution.
  // Slopes preserve the grooves where a single triangle covers several lugs.
  let imprint=deformationAt(uv);
  localSun=imprintLight(uv,imprint.x,l);
  let steps=min(1.,imprint.w*1.84)-min(.25,max(0.,imprint.x)*11.);
  let bank=imprint.yz;
  slopeScan*=1.-imprint.w*.54;
  let ridge=fb(uv*vec2f(.061,.31));
  let grains=(grit-.5)*(1.-smoothstep(.015,.1,pixel))+(fine-.5)*(1.-smoothstep(.002,.015,pixel));
  let slope=uv.x*44.+uv.y*6.+waves*15.+broad*29.+mottled*2.7;
  let corrugation=(sin(slope)+.33*sin(slope*2.))*smoothstep(.31,.78,ridge)*(1.-smoothstep(.025,.17,pixel));
  n=normalize(n-Y+vec3f(slopeScan.x+grains*.116+(mottled-.5)*.075+corrugation*.024+bank.x+rut.x,1,slopeScan.y+rut.y+ripples*.085*waves+grains*.1+(ridge-.5)*.14+bank.y));
  albedo=mix(vec3f(.438,.574,.551),vec3f(.776,.983,.913),smoothstep(.22,.65,ridge*.55+broad*.45))*(.842+.24*waves+.19*grains+rut.z);
  let stream=fb(uv*vec2f(.084,1.23)+vec2f(.23*waves,.53*broad));
  let scoured=smoothstep(.46,.778,stream);
  albedo*=1.+flakes*(1.-tire*.81)*((hard.b-.48)*.76+.062*(packing-.5));
  albedo*=(1.-.33*min(steps,1.))*(.658+.44*fineScan.b+.242*midScan.b)*(.927+.113*stream+.056*scoured);
  // A coarse wind field breaks up the salt pan into scoured and sheltered
  // regions. These are fixed in metres: the same channels continue from
  // the deck into the middle distance when the small grains filter out.
  if dist>18. {
    let flow=mat2x2f(.982,.188,-.188,.982);
    let flat=flow*uv;
    let drift=fb(flat*vec2f(.0087,.0218));
    let windward=fb(flat*.0041+vec2f(73.12,5.88));
    let bend=vec2f(windward,drift)*32.+vec2f(3.8*ridge,1.3*broad);
    let shore=flat+bend;
    let powder=fb(shore*vec2f(.023,.131));
    let scour=smoothstep(.387,.694,drift*.39+windward*.22+powder*.39);
    let slip=vec2f(.0087,.0274);
    let driftBed=textureSampleGrad(sand,sandFilter,shore*slip,flow*du*slip,flow*dv*slip).rgb;
    let pans=textureSampleGrad(saltCrust,sandFilter,rot*shore*.0119,rot*flow*du*.0119,rot*flow*dv*.0119).rgb;
    let stones=textureSampleGrad(sand,sandFilter,bed*shore*.053,bed*flow*du*.053,bed*flow*dv*.053).rgb;
    let visible=smoothstep(18.,89.,dist)*(1.-smoothstep(1180.,3930.,dist));
    let exposed=visible*scour;
    let rippled=vec2f(.298,-.533)*(driftBed.rg-.5);
    let saltPan=transpose(rot)*((pans.rg-.5)*vec2f(.361,-.361));
    let smallBank=transpose(bed)*((stones.rg-.5)*vec2f(.301,-.301));
    let relief=transpose(flow)*(mix(rippled,saltPan,scour)+smallBank*(1.-.49*scour));
    n=normalize(n+vec3f(relief.x,0.,relief.y)*visible);
    let deposits=.37*(driftBed.b-.5)+.33*(stones.b-.5)+.16*(powder-.5);
    let outcrop=.58*(pans.b-.485)-.116+.153*(ridge-.5)+.17*(stones.b-.5);
    albedo*=1.+visible*(mix(deposits,outcrop,scour)+.214*(windward-.5)+.061);
    albedo*=mix(vec3f(1.),vec3f(1.029,.978,.944),exposed);
  }
  let wash=exp(-length((uv-vec2f(14.81,45.))*vec2f(.061,.128)));
  albedo=mix(albedo,albedo*vec3f(1.67,.89,.689),wash*(.71+.29*scoured));
  ao=(1.-.32*min(steps,1.))*(.45+.55*smoothstep(-.3,2.,base));
  for(var j=0;j<2;j++){
   let o=select(vec2f(14.82,43.6),vec2f(3,43),j==1);
   let extent=select(vec2f(3.66,2.2),vec2f(3.,1.1),j==1);
   ao*=.36+.64*smoothstep(0.,1.8,length(max(abs(select(uv-o,truck,j==1))-extent,vec2f(0.))));
  }
  for(var k=0;k<3;k++){
   let axle=select(select(-2.13,1.1,k==1),2.57,k==2);
   let offset=vec2f(truck.x-axle,abs(truck.y)-1.09);
   contact*=1.-.92*exp(-dot(offset,offset)*9.);
  }
  let ledge=length(max(abs(uv-vec2f(14.82,43.6))-vec2f(3.90,2.3),vec2f(0.)));
  let buried=1.-smoothstep(.009,.26,p.y);
  contact*=1.-.87*exp(-ledge*6.)*buried;
  ao=mix(ao,1.,(1.-buried)*.86);
  if s.settings.z!=1.{
   let footLocal=mat2x2f(.6,.8,-.8,.6)*(uv-vec2f(8.24,42.21));
   for(var j=0;j<2;j++){
    let side=select(-1.,1.,j==1);
    let a=side*.18+.12;
    let local=footLocal-vec2f(.167*side-.019,.114*side);
    let q=mat2x2f(cos(a),-sin(a),sin(a),cos(a))*local+vec2f(0.,.063);
    let offset=max(abs(q)-vec2f(.069,.131),vec2f(0.));
    contact*=1.-.94*exp(-dot(offset,offset)*166.);
   }
  }
  spec=.012;roughness=.86-.17*imprint.w;
  if groundMode==1u{
    albedo=mix(albedo,vec3f(.93,.967,1.04),.45)*vec3f(1.12,1.07,1.23)*(1.-.31*imprint.w);
    roughness=.91-.32*imprint.w;
    spec=.024;
  }else if groundMode==2u{
    albedo*=vec3f(.237,.107,.064)*(1.-.46*imprint.w);
    roughness=.51-.34*imprint.w;
    spec=.035+.035*imprint.w;
  }

 }else{
  let paint=i.m==1.||i.m==15.||curved;
  if i.m==9.||i.m==2.{albedo=vec3f(.032,.036,.037);}
  if i.m==10.{
   let plate=uv*vec2f(17.,8.);
   let grid=abs(fract(plate)-.5);
   let gap=max(grid.x,grid.y*.842);
   let fade=1.-smoothstep(.025,.128,pixel);
   let holes=1.-smoothstep(.248,.309,gap);
   let edge=1.-smoothstep(.0,.044,abs(gap-.319));
   let rush=fb(uv*vec2f(.69,5.23));
   let stain=fb(uv*vec2f(5.3,2.45));
   let patina=smoothstep(.49,.816,stain*.56+rush*.44);
   albedo=mix(vec3f(.164,.171,.163),vec3f(.203,.088,.044),patina);
   albedo*=.89+.35*(broad-.5)+fade*(edge*.36-.76*holes);
   spec=.085*(1.-.76*holes*fade);
   roughness=.48+patina*.23;
  }
  if i.m==14.{
    let slab=vec2f(uv.x/5.4,p.y/2.77);
    let mortar=max(stripe(slab.x,.003,.13*pixel),stripe(slab.y,.009,.26*pixel));
    let form=fb(uv*vec2f(.37,.058))*.5+.31*broad+.19*mottled;
    let ties=fract(slab*vec2f(4.,2.))-.5;
    let hole=length(ties);
    let wear=fb(uv*vec2f(.84,.103))*.62+fb(uv*.079)*.38;
    let leak=smoothstep(.50,.797,fb(uv*vec2f(2.,.077))*.46+wear*.54);
    let edge=1.-smoothstep(.029,.044+pixel*.47,hole);
    let grain=grit*.54+.19*fine+.27*mottled;
    let pock=smoothstep(.691,.832,grain)*smoothstep(.39,.72,wear);
    let wet=1.-smoothstep(.9,5.,p.y+1.85*broad);
    let chip=smoothstep(.69,.879,.62*wear+.29*mottled+.22*mortar);
    albedo=mix(vec3f(.072,.077,.073),vec3f(.291,.274,.239),form);
    albedo*=(1.-.43*mortar-.58*leak)*(.61+.39*smoothstep(0.,21.,p.y));
    albedo*=1.-.68*edge*(1.-smoothstep(.032,.18,pixel))-.47*pock;
    albedo=mix(albedo,vec3f(.052,.044,.036),.84*chip);
    albedo=mix(albedo,vec3f(.208,.161,.109),.36*wet);
    n=normalize(n+vec3f((grit-.5)*.12,(grain-.5)*.25,(fine-.5)*.14));
    roughness=.875-.14*wet;
    spec=.021;
  }
  if i.m==3.{albedo=vec3f(.25,.234,.209);roughness=.42;spec=.094;}
  if i.m==19.{
    let soot=smoothstep(.19,.88,.33*grit+.67*fb(uv*vec2f(.57,2.07)));
    albedo=mix(vec3f(.038,.039,.037),vec3f(.173,.084,.045),soot);
    roughness=.414+.28*soot;
    spec=.063;
  }
  if i.m==16.{albedo=vec3f(.261,.103,.073);roughness=.54;spec=.041;}
  if i.m==4.{albedo=vec3f(.85,.75,.56);}
  if i.m==4.&&p.z< -1000. {
    // Dust gathers on the inside race, especially below a bearing.
    let race=p.xy-vec2f(-350.,365.);
    let angle=atan2(race.x,race.y)*11.45916;
    let height=length(race)-308.;
    let rail=smoothstep(.21,.49,abs(height-2.46));
    let lap=stripe(angle*2.,.016,.083*pixel);
    let grease=fb(uv*vec2f(.16,.034)+.6*broad);
    albedo=mix(vec3f(.102,.076,.051),vec3f(.518,.433,.274),rail*(.35+.59*grease));
    albedo*=1.-.72*lap;
    roughness=.43+.26*grease;
    spec=.075;
  }
  if i.m==4.&&abs(truck.x)<3.6&&abs(truck.y)<1.55{albedo=vec3f(.85,.873,.818);}
  if i.m==12.||i.m==13.{
    let fuzziness=1.-smoothstep(.0006,.0021,pixel);
    let weave=sin(uv.x*1587.+mottled)*sin(uv.y*1868.+grit)*fuzziness;
    let stain=fb(uv*vec2f(11.,16.));
    let canvas=fb(uv*vec2f(114.,148.));
    let threads=(.045*sin(uv.y*928.+stain)+.031*sin(uv.x*1245.+canvas))*fuzziness;
    let collar=1.-smoothstep(.018,.106,abs(p.y-1.46));
    let grime=1.-smoothstep(.03,.55,p.y);
    albedo=select(vec3f(.689,.697,.641),vec3f(.106,.089,.072),i.m==13.);
    albedo*=(.813+.31*stain+.095*weave)*(1.-.49*grime-.38*collar);
    let dustPatch=smoothstep(.44,.765,.59*stain+.41*canvas)*(.32+.68*grime);
    albedo=mix(albedo,albedo*vec3f(.471,.337,.291),dustPatch*.627);
    albedo*=.872+.258*canvas+threads;
    let fuzz=pow(1.-sat(dot(n,-d)),3.85);
    emission+=vec3f(.048,.058,.065)*fuzz*(.6+.52*stain);
    if i.m==12. {
      let stitch=fb(uv*vec2f(33.,168.));
      n=normalize(n+.127*vec3f(stitch-.5,canvas-.5,stain-.5));
      albedo*=.89+.226*stitch;
    }
    roughness=.84;spec=.016;
  }
  if i.m==11.{
    let axle=select(select(-2.13,1.1,truck.x>-.4),2.57,truck.x>1.8);
    let centered=vec2f(truck.x-axle,p.y-.62);
    let r=length(centered);
    let a=atan2(centered.x,centered.y);
    let az=a*5.41127;
    let letter=stripe(r*14.+.305,.201,.086)*stripe(az*3.,.29,.103);
    let side=(1.-smoothstep(.015,.09,pixel))*smoothstep(1.257,1.324,abs(truck.y));
    let rubber=.76+.27*grit+.156*broad+.104*noise(vec2f(a*65.,r*8.));
    let piping=stripe(r*12.87,.037,pixel*5.);
    let across=abs(abs(truck.y)-1.09);
    let dustUV=vec2f(a*.829,across*3.16);
    let flake=fb(dustUV*5.91+vec2f(axle,1.44));
    let groundSide=1.-smoothstep(.029,.374,p.y);
    let shoulder=smoothstep(.531,.579,r)*(1.-smoothstep(.196,.233,across));
    let lodged=shoulder*(1.-smoothstep(.582,.623,r+.13*max(0.,across-.105)));
    let residue=smoothstep(.437,.858,flake*.54+grit*.26+broad*.2+.17*groundSide);
    let crust=residue*(.029+.128*lodged+.056*groundSide+.037*shoulder);
    albedo=vec3f(.024,.024,.026)*rubber*(1.+side*(piping*.76+letter*.43));
    albedo+=vec3f(.922,.845,.701)*crust;
    albedo*=1.-.52*lodged;
    roughness=.66-.173*side+.11*residue;
    spec=.025;
  }
  if i.m==5.{
    // Coated glass reflects the sky, salt and lower lip of the nearest bowl.
    let ray=reflect(d,normalize(n+vec3f(.0017*mottled,.0012*grit,.001)));
    let skyTint=mix(vec3f(.016,.073,.124),haze,exp(-max(0.,ray.y)*11.));
    let toLip=(79.-p.y)/max(.001,ray.y);
    let under=1.-smoothstep(108.,113.,length(global+ray.xz*toLip));
    let reflected=mix(mix(vec3f(.48,.475,.406),skyTint,smoothstep(-.034,.031,ray.y)),vec3f(.37,.083,.037),under);
    let helmet=distance(p,vec3f(8.24,1.625,42.21))<.49;
    let fresnel=select(.061,.41,helmet)+select(.88,.57,helmet)*pow(1.-sat(dot(n,-d)),5.);
    albedo=vec3f(.004,.006,.007);
    var transmitted=vec3f(0.);
    var tint=vec3f(.67,.79,.88);
    let filmDust=textureSampleGrad(weather,sandFilter,uv*.91,wearDx*.91,wearDy*.91).rg;
    if p.x>10.85&&p.x<18.75&&p.z>40.9&&p.z<46.{
      let stretch=vec3f(1.18,1.115,1.);
      let coord=(p-vec3f(14.82,0.,43.6))/stretch+vec3f(15.,0.,46.);
      transmitted=insideCabin(coord,d/stretch,pixel);
      tint=vec3f(.949,.852,.828);
    }else if abs(truck.x)<3.62&&abs(truck.y)<1.62{
      let td=truckAxes*d.xz;
      transmitted=insideCoach(vec3f(truck.x,p.y,truck.y),vec3f(td.x,d.y,td.y));
    }else{
      tint=vec3f(2.06,1.074,.29);
      transmitted=vec3f(.003,.002,.002);

    }
    emission=mix(transmitted,reflected,fresnel)*tint*(.9+.16*mottled);
    emission+=vec3f(.074,.053,.035)*(.51*filmDust.r+.167*filmDust.g);
    emission+=glow(ray)*.25;
    // Reproject against a small local volume for opposite panes and against
    // the plane of the salt for reflections below the horizon. Captures
    // contain the actual sky, vehicle, field and cast shadows in linear HDR.
    let pane=select(select(1,2,abs(n.x)>.63),3,abs(truck.x)<3.62&&abs(truck.y)<1.62);
    let windshield=pane==3&&abs(n.y)>.3;
    let probe=select(select(pane,6,windshield),0,helmet);
    if s.settings.z==0. && s.settings.w>f32(probe) {
      let offset=p-s.probes[probe].xyz;
      let groundHit=p.y/max(.00001,-ray.y);
      let planeRange=mix(61.,min(61.,groundHit),1.-smoothstep(-.21,-.04,ray.y));
      let toward=normalize(ray+offset/max(.24,planeRange));
      var reflectedWorld=textureSampleLevel(radianceProbes,linearRepeat,toward,probe,0.).rgb;
      // A shallow cone of directions softens the texel grid. The curvature
      // of the visor spreads rays over more of the probe at a distance.
      {
        let tangent=normalize(cross(toward,select(Y,vec3f(1.,0.,0.),abs(toward.y)>.94)));
        let spread=select(select(.0064,.0037,windshield),clamp(.0027+.0031*dist,.0042,.026),helmet);
        let u=tangent*spread;
        let v=cross(toward,u);
        var cone=vec3f(.0);
        for(var j=0;j<4;j++){
          let offset=select(u,v,j>=2)*select(-1.,1.,j%2==0);
          cone+=textureSampleLevel(radianceProbes,linearRepeat,toward+offset,probe,0.).rgb;
        }
        reflectedWorld=.28*reflectedWorld+.18*cone;
      }
      let edge=pow(1.-sat(dot(-d,n)),2.94);
      var glazing=mix(transmitted,reflectedWorld,.158+.829*edge)*tint;
      if windshield {
        let polarizer=mix(vec3f(.256,.419,.522),vec3f(.633,.694,.72),edge);
        glazing=transmitted*.83+reflectedWorld*polarizer*(.407+.559*edge);
        glazing+=vec3f(.009,.014,.017)*(.55+.45*mottled);
      }
      if helmet{
        let coating=mix(vec3f(.82,.422,.119),vec3f(.966,.918,.768),edge);
        let scatter=fb(uv*vec2f(81.,233.));
        let grime=smoothstep(.68,.91,scatter*.64+.36*grit+.35*filmDust.r);
        glazing=coating*(.0074+reflectedWorld)*(.861+.066*grit);
        glazing+=vec3f(.024,.037,.052)*pow(1.-sat(dot(-d,n)),1.96);
        glazing=mix(glazing,vec3f(.273,.219,.151),grime*.239);
      }
      let silicate=(.62*filmDust.r+.25*filmDust.g)*vec3f(.141,.089,.037)*select(1.,.24,helmet);
      emission=glazing*(.918+.137*mottled)+silicate;
    }
    roughness=.137;spec=.053;
  }
  if i.m==17.{
    let local=vec2f(abs(truck.y)-.964,p.y-1.215);
    let r=length(local);
    let curve=normalize(n+vec3f(-.27*local.x,local.y,.96*local.x)*5.1);
    let reflected=reflect(d,curve);
    let lens=mix(vec3f(.105,.126,.152),vec3f(.617,.645,.59),1.-smoothstep(-.039,.033,reflected.y));
    let bevel=1.-smoothstep(.081,.119,r);
    let prism=sin(local.x*417.+.31*sin(local.y*166.));
    let center=1.-smoothstep(.018,.039,r);
    let bezel=stripe(r*9.53,.047,.04);
    albedo=vec3f(.051,.059,.063);
    emission=lens*(.318+.104*prism+.09*bevel+.18*bezel)+glow(reflected)*.21+.041*center;
    roughness=.139;
    spec=.083;
  }
  if i.m==18.{
    let lens=sin(uv.x*726.)*.5+.5;
    let fluting=mix(lens,.5,smoothstep(.001,.006,pixel));
    albedo=vec3f(.602,.139,.019)*(.44+.56*fluting);
    emission=vec3f(.111,.032,.002)*(.54+.46*fluting);
    roughness=.222;
    spec=.088;
  }
  if i.m==6.{emission=select(vec3f(4.,.53,.052),vec3f(37.,1.3,.4),p.y>5.)*select(1.,.44+pow(.5+.5*cos(t*3.),6.),p.y>3.1);}
  if i.m==7.{albedo=vec3f(.06);emission=vec3f(2.,.29,.035)*pow(max(0.,cos(atan2(local.x,local.y)*12.+t*.33)),18.);}
  var ink=vec2f(-1.);
  var pigment=vec3f(.88,.793,.56);
  var inkScale=1.;
  if i.m==20.&&p.y>18.&&p.y<27.&&!bowl{
    ink=vec2f((atan2(local.x,local.y)-.6)*-3.35+.5,(27.-p.y)/9.);
    inkScale=.13;
  }
  if paint&&p.z>41.30&&p.z<41.49{
   ink=vec2f((p.x-15.304)*1.064,(3.133-p.y)*1.175);
  }
  if i.m==4.&&abs(truck.y)<1.28&&abs(truck.y)>1.252&&truck.x>-.68&&truck.x<3.29{
    ink=vec2f((truck.x-1.4)*.65,(2.91-p.y)*.88);
    pigment=vec3f(.034,.047,.048);
  }
  if i.m==12.&&p.y>.595&&p.y<.859{
    // Project the marking in the same cylindrical coordinates as the leg.
    // The binding follows rows 8..20 and meridians 16..20 of the garment.
    let leg=mat2x2f(.6,.8,-.8,.6)*(p.xz-vec2f(8.24,42.21));
    let q=vec3f(leg.x+.163,p.y-.515,leg.y+.13252);
    let axis=vec3f(.042,.405,.15052);
    let v=normalize(cross(vec3f(1.,0.,0.),axis));
    let u=normalize(cross(axis,v));
    let arc=atan2(dot(q,u),-dot(q,v)/1.045);
    let along=dot(q,axis)/dot(axis,axis);
    let label=vec2f(arc*.95493+.5,(.625-along)/.375);
    if all(label>=vec2f(0.))&&all(label<=vec2f(1.))&&dot(q,v)>-.18 {
      let border=min(label,1.-label);
      let stitch=1.-smoothstep(.003,.016,abs(min(border.x,border.y)-.046));
      let thread=step(.26,fract((label.x+label.y)*21.))*(1.-smoothstep(.0016,.005,pixel));
      albedo*=vec3f(.222,.263,.271)+.47*thread*stitch;
      ink=(label-vec2f(.064,.133))*vec2f(1.103,1.24);
      inkScale=8.56;
      pigment=vec3f(1.1,1.01,.865);
    }
  }
  if all(ink>=vec2f(0.))&&all(ink<vec2f(1.)){
    let lod=log2(max(1.,pixel*inkScale*516.));
    let coverage=textureSampleLevel(stencil,sandFilter,ink,lod).r*(1.-smoothstep(7.1,9.3,lod));
    albedo=mix(albedo,pigment,coverage*smoothstep(.16,.47,mottled)*.68);
  }
  let streak=fb(uv*vec2f(5.,.13));
  let wear=grit*.26+mottled*.39+broad*.23+streak*.12;

  let angle=wallAngle*.159155;
  let weldWarp=(fb(wearUV*vec2f(.4,.94))-.5)*.0018;
  let plate=select(vec2f(angle*19.,p.y/7.),vec2f(angle*39.,radial/16.),bowl)+weldWarp;
  let frame=p.xy-vec2f(-350.,365.);
  let polar=vec2f(atan2(frame.x,frame.y)*11.45916,(length(frame)-321.)/15.);
  let panel=select(select(uv/vec2f(10,9),plate,curved),polar,i.m==15.);
  if i.m==15.{
    let soot=fb(p.xy*vec2f(.297,.021)+.11*broad);
    let streaks=fb(p.xy*vec2f(1.18,.024)+soot*.47);
    let level=noise(floor(polar)*vec2f(1.,3.));
    let film=fb(p.xy*vec2f(.02,.032)+soot*.35);
    let split=stripe(polar.x,.009,.035*pixel);
    let runoff=smoothstep(.49,.81,soot*.56+streaks*.44);
    let wear=smoothstep(.42,.81,film+.18*streaks);
    let dust=1.-smoothstep(0.,96.,p.y);
    let seal=exp(-abs(polar.y-1.52)*2.8);
    let repaired=smoothstep(.896,.963,level);
    albedo=mix(vec3f(.414,.069,.04),vec3f(.653,.147,.062),wear);
    albedo=mix(albedo,vec3f(.288,.05,.026),repaired*.59);
    albedo*=.87+.21*level-.36*runoff-.33*dust-.42*seal-.42*split;
    albedo+=vec3f(.17,.115,.083)*smoothstep(.4,.85,streaks)*dust;
    roughness=.513+.194*wear+.14*runoff;
    spec=.039;
  }
  let welding=select(.002,.0027,root.w>0.&&curved&&i.m!=20.);
  let seam=max(stripe(panel.x,welding,pixel*.067),stripe(panel.y,welding,pixel*.091));
  let edge=max(stripe(panel.x+.004,.0015,pixel*.07),stripe(panel.y+.005,.0015,pixel*.084));
  let rivets=stripe(panel.x+.008,.003,pixel*.1)*stripe(panel.y*14.,.035,pixel*1.2);
  let scratch=noise(uv*vec2f(.45,26.)+streak*.61);
  let chip=smoothstep(.682,.764,wear+.2*seam+.07*(scratch-.5));
  if paint{
    if i.m==20.&&!bowl{
      let abrasion=smoothstep(.3,.73,fb(wearUV*vec2f(1.52,.63))+.2*streak);
      albedo=mix(albedo,vec3f(.812,.291,.132),abrasion*.395);
      let cold=1.-smoothstep(-.04,.156,dot(n,l));
      albedo=mix(albedo,vec3f(.304,.122,.116),cold*.887);
    }
    if bowl{
      albedo=select(vec3f(.455,.137,.079),vec3f(.453,.109,.077),i.m==20.);
      if i.m==20. {
        // The sheltered paint retains a warmer binder. Abrasion and
        // direct exposure progressively dull the outer courses.
        let exposure=smoothstep(35.,84.,radial+6.*(broad-.5));
        albedo*=mix(vec3f(1.192,1.145,1.077),vec3f(.837,.766,.789),exposure);
        roughness=.749+.061*exposure+.096*(broad-.5);
        spec=.017;
      }
    }
    if bowl&&i.m!=20.&&n.y<0.{
      // The west line uses the older, less saturated mineral primer.
      albedo=mix(albedo,vec3f(.688,.15,.088),sat(-n.y*1.33));
    }
    let freq=select(.056,.127,p.y<4.);
    let marks=textureSampleGrad(weather,sandFilter,wearUV*freq,wearDx*freq,wearDy*freq).rg;
    let scars=textureSampleGrad(weather,sandFilter,wearUV*.031+.46,wearDx*.031,wearDy*.031).rg;
    let localStress=fb(wearUV*vec2f(.17,.079));
    let scaleDamage=select(1.,.57+1.3*smoothstep(.48,.723,localStress),bowl);
    var oxidation=sat((marks.r*1.11+scars.r*.96)*(.21+1.19*broad+seam*2.)*scaleDamage+.17*marks.g);
    var scrape=marks.g*.65+scars.g*.51;
    if i.m==20.{
      let course=mat2x2f(.995,-.098,.090,.916)*.0152;
      let cut=textureSampleGrad(weather,sandFilter,course*wearUV+vec2f(.276,.631),course*wearDx,course*wearDy).rg;
      let spall=smoothstep(.314,.774,localStress)*(.52+.48*streak);
      oxidation=sat(oxidation+smoothstep(.112,.71,cut.r)*spall*(.62+seam));
      scrape+=smoothstep(.064,.297,cut.g)*(.41+.42*spall);
    }
    let bleed=fb(wearUV*vec2f(3.,.17));
    let weathering=smoothstep(.5,.85,bleed)*smoothstep(.4,.72,broad);
    albedo*=max(.089,1.-weathering*.43-scrape*.55);
    albedo=mix(albedo,vec3f(.039,.033,.028),smoothstep(.105,.62,oxidation));
    albedo+=vec3f(.217,.2,.17)*smoothstep(.63,.84,oxidation);
    // Thin fractures expose the primer and occasional islands of bare
    // metal. They catch skylight even on the unlit side of the pedestal.
    if curved {
      let flakes=smoothstep(.267,.724,oxidation)*smoothstep(.37,.84,mottled);
      let flakeLight=mix(vec3f(.117,.219,.258),vec3f(.48,.512,.436),sat(dot(n,l)));
      emission+=flakes*flakeLight*(.44+.56*fine);
      spec+=.064*flakes;
    }
    roughness=clamp(roughness+.21*weathering-.38*oxidation,.21,.9);
    albedo=mix(albedo,vec3f(.072,.049,.033),chip);
    albedo*=max(.04,1.-1.25*seam-.5*rivets);
    albedo*=.962+.075*noise(floor(panel))+.34*edge;
    if curved {
      // Hairline tool paths, mineral streaking under welded panels and tiny
      // ridges giving a glancing edge to otherwise flat, very large plates.
      let lapse=fract(panel);
      let flood=fb(wearUV*vec2f(2.83,.069));
      let leach=smoothstep(.38,.85,flood)*exp(-12.*(1.-lapse.y));
      let burnish=fb(wearUV*vec2f(.136,5.6)+vec2f(0.,localStress*.43));
      let flaw=smoothstep(.54,.79,burnish)*smoothstep(.27,.76,localStress);
      let hair=stripe(wearUV.y*.486+noise(floor(wearUV.y*.486)+vec2f(18.9,.0))*.6,.0047,.49*pixel);
      let polish=(.38+.62*burnish)*scrape;
      let run=smoothstep(.667,.856,.56*flood+.44*streak);
      let abrasion=select(run*.287,flaw*.184+hair*.26,bowl);
      albedo*=1.-.15*leach-abrasion-.22*polish;
      let specPatch=vec3f(.22,.164,.101)*(.13*flaw+.32*polish+.14*edge);
      albedo+=specPatch;
      let join=sin(6.283*panel.x)*max(.0,1.-smoothstep(.001,.011,min(lapse.x,1.-lapse.x)));
      n=normalize(n+(vec3f(cos(wallAngle),0.,-sin(wallAngle))*join*2.3
              +vec3f(0.,.077*(burnish-.5),.051*(flood-.5)))*(1.-smoothstep(.055,.74,pixel)));
      roughness=clamp(roughness+.113*leach-.17*polish-.051*edge,.216,.93);
    }
  }
  if i.m==4.&&abs(truck.x)<3.6&&abs(truck.y)<1.55{
    let upright=vec2f(truck.x+truck.y*.44,p.y);
    let rain=fb(upright*vec2f(18.,1.16));
    let grime=fb(upright*vec2f(4.39,2.91));
    let stains=textureSampleGrad(weather,sandFilter,upright*.132,wearDx*.132,wearDy*.132).rg;
    let rust=smoothstep(.671,.917,.56*rain+.42*grime+.65*stains.x+.32*stains.y);
    let road=smoothstep(.42,.96,grime*.69+rain*.44+.45*(1.-smoothstep(.56,1.6,p.y)));
    albedo=mix(albedo,vec3f(.071,.046,.023),rust*.83+road*.41);
    albedo*=.945+.1*rain;
    spec=.042;
    roughness=.395+road*.23;
  }
  let finish=.42+.44*broad+.33*streak+.25*mottled+.15*grit;
  albedo*=mix(finish,1.,select(0.,.227,curved));
  if paint {
   albedo*=1.-.38*smoothstep(.69,.89,streak)*smoothstep(.36,.71,broad);
   albedo+=vec3f(.145,.089,.041)*smoothstep(.84,.98,scratch)*smoothstep(.56,.77,mottled);
  }
  // On the catwalk, powder accumulates on upward facing edges. Boots and
  // gloves polish the paint back to the zinc along the tops of the rails.
  if p.x>85.&&p.x<108.&&p.y>21.88&&p.y<23.24&&p.z>84.8&&p.z<101.2&&!curved {
    let rail=p.y>22.24;
    let stanchion=smoothstep(.91,.996,abs(n.y));
    let basis=select(p.xy,p.zy,abs(n.x)>abs(n.z));
    let along=select(uv,basis,rail);
    let zinc=fb(along*vec2f(32.6,65.24)+streak*.54);
    let grain=fb(along*vec2f(13.7,317.)+.12*zinc);
    let cover=fb(along*vec2f(2.96,11.9)+.411*zinc);
    let flecks=textureSampleGrad(weather,sandFilter,along*.69,wearDx*.69,wearDy*.69).rg;
    let patina=smoothstep(.39,.85,.53*cover+.32*zinc+.15*grain+.63*flecks.r);
    let scuff=smoothstep(.592,.814,zinc*.46+grain*.47+.128*cover+.44*flecks.r+.41*flecks.g);
    let touch=smoothstep(22.94,23.12,p.y)*sat(.43+.57*n.y);
    if i.m==4.||i.m==1. {
      let loss=sat(.94*scuff+.145*patina+touch*(.074+.428*scuff));
      albedo=mix(albedo,vec3f(.105,.062,.038),loss);
      albedo+=vec3f(.23,.222,.187)*smoothstep(.7,.98,loss)*(.45+grain);
      spec+=touch*.044;
      roughness=clamp(.54+.24*patina-.33*touch,.21,.87);
    }else{
      albedo*=.704+.522*zinc+.24*(grain-.47);
      albedo=mix(albedo,vec3f(.104,.049,.021),patina*.626);
      spec+=.044*(1.-patina);
      roughness=.37+.28*patina;
    }
    let salt=sat(n.y)*stanchion*(1.-touch)*smoothstep(.44,.74,cover*.7+zinc*.3);
    albedo+=vec3f(.146,.155,.157)*salt;
    n=normalize(n+vec3f(grain-.5,zinc-.5,scuff-.5)*.079);
  }
  albedo=mix(albedo,vec3f(.77,.695,.57),select(select(.18,.031,i.m==11.||i.m==2.),.65,paint)*(1.-smoothstep(0.,.32,p.y-mottled*.27)));
  ao=.56+.44*smoothstep(0.,1.5,p.y);
  if suited {
    let accessibility=1.-.87*i.bounced.x;
    ao*=accessibility;
    if i.m!=6.&&i.m!=5. {emission*=accessibility;}
    // Fine scratches in the lamp housings and embedded powder on the
    // fingertips and toe boxes. Stay in the undeformed material frame.
    let grain=fb(uv*vec2f(222.,304.));
    let salt=fb(uv*vec2f(31.,43.));
    let deposit=smoothstep(.39,.801,.53*grain+.47*salt);
    if i.m==2.||i.m==13. {
      let sole=1.-smoothstep(.027,.182,p.y);
      let touch=select(.0,.16,i.bounced.y< -3.5);
      albedo+=vec3f(.272,.24,.174)*(.035+touch+.39*sole)*deposit;
      roughness=.56+.21*grain;
    }
    if i.m==3.||i.m==4. {
      let scrape=fb(uv*vec2f(14.27,356.8));
      let grit=smoothstep(.691,.897,grain*.46+scrape*.36+.25*salt);
      albedo*=1.-.59*grit;
      roughness=.352+.28*grain;
      spec+=.022*(1.-grit);
    }
    if i.bounced.y< -3.5 && i.m==12. && p.y<1.27{
      albedo*=.763-.287*deposit;
    }
  }
  n=normalize(n+vec3f(grit-.5,mottled-.5,fine-.5)*(.068+.08*chip));
 }
 var sun=sunlight(p,normalize(i.n));
 if ground&&dist<228.&&s.settings.z==0.{sun=groundShadow(p,sun);}
 sun*=localSun;
 let lambert=max(0.,dot(n,l));
 let direct=vec3f(1.68,1.425,1.115)*sun*select(1.,1.04,ground);
 let sky=vec3f(.049,.106,.174)*(.58+.42*n.y)*(1.-.57*smoothstep(18.,43.,p.y)*(1.-smoothstep(25.,128.,length(global))));
 let westShell=curved&&i.m!=20.&&root.w>0.&&bowl;
 let lipRadius=select(111.,75.9,westShell);
 let skylight=select(.137+1.09*smoothstep(15.,107.,length(global)),.323+.592*smoothstep(19.,lipRadius,radial),curved&&i.m!=20.);
 var bounce=vec3f(.552,.441,.356)*(.52-.48*n.y)*skylight*(1.-.35*smoothstep(160.,460.,dist));
 if i.m==20. {
   let saltLight=vec3f(.049,.106,.174)*i.bounced.x+vec3f(1.68,1.425,1.115)*l.y*i.bounced.y;
   let hidden=sat((.5-.5*n.y)-i.bounced.x);
   let reflected=saltLight*vec3f(1.047,.942,.791)+vec3f(.128,.052,.026)*hidden;
   let cavity=smoothstep(19.,55.,radial);
   let strength=select(.52,.93,bowl);
   bounce=mix(bounce,reflected*(.621+.421*cavity),strength);
 }
 // GGX distribution, correlated Smith visibility, Schlick Fresnel.
 let bisector=normalize(l-d);
 let nh=sat(dot(n,bisector));
 let nv=max(.001,dot(n,-d));
 let a2=roughness*roughness*roughness*roughness;
 let denom=nh*nh*(a2-1.)+1.;
 let distribution=a2/(3.14159*denom*denom);
 let va=lambert*sqrt(nv*nv*(1.-a2)+a2);
 let vb=nv*sqrt(lambert*lambert*(1.-a2)+a2);
 let fresnel=spec+(1.-spec)*pow(1.-sat(dot(l,bisector)),5.);
 var glint=vec3f(distribution*fresnel*lambert*.5/max(.001,va+vb));
 // Grazing rays through weathered oxide see the bright salt plain in the
 // clear coat. Near the lip, their reflected ray passes above the horizon.
 if i.m==20. && bowl && n.y<0.{
   let reflected=reflect(d,n);
   let view=pow(1.-sat(nv),2.46);
   let horizon=1.-smoothstep(-.135,.277,reflected.y);
   let returned=vec3f(.391,.352,.276)*i.bounced.y+vec3f(.08,.143,.163)*i.bounced.x;
   let coat=albedo*vec3f(3.42,3.33,2.12);
   // The exposed coat skims the bright plain at the tangent. The last
   // strip of paint catches a narrow, broken highlight at grazing angles.
   let edge=1.-smoothstep(.028,.31,nv);
   let scuff=fb(wearUV*vec2f(.376,9.32));
   let scratch=smoothstep(.435,.839,scuff+(.5-mottled)*.167);
   let polish=(.51+.49*sat(i.bounced.y*2.31))*edge*(.65+scratch*.51);
   let filmLight=vec3f(.138,.081,.032)*polish;
   emission+=filmLight*mix(vec3f(.055),sat(length(albedo)*1.9)*vec3f(1.),.84);
   let cut=1.-.51*smoothstep(.812,.945,roughness);
   let lit=saltExposure(vec3f(p.x,0.,p.z)+vec3f(reflected.x,0.,reflected.z)*min(612.,p.y/max(.04,-reflected.y)));
   emission+=returned*coat*view*horizon*cut*(.93+.263*lit);
   let skySheen=vec3f(.026,.055,.083)*(1.-horizon)*view;
   emission+=skySheen*.09;
   glint*=vec3f(.589,.272,.195);
 }
 // The high-tilt receivers expose a broad arc of plain at the lip.
 // Preserve a grazing reflection even when seams are subpixel.
 if westShell && n.y<0. {
   let reflected=reflect(d,n);
   let opening=smoothstep(28.,75.9,radial);
   let towardGround=1.-smoothstep(-.48,.27,reflected.y);
   let glaze=pow(1.-sat(nv),2.22)*opening*(.28+.72*towardGround);
   emission+=vec3f(.227,.132,.087)*glaze*(.69+.31*sat(-n.y));
 }
 let bouncedPaint=vec3f(.282,.067,.019)*exp(-max(0.,base)/18.)*max(0.,n.y);
 var diffuseLight=localIrradiance(p,n,sky+bounce+bouncedPaint);
 // The lower half of the white plain is a wide reflector. A nearby
 // upright face receives the strongest return just outside the cast
 // shadow of the building. Sample beyond the local capture's blind spots.
 if !ground && !curved && p.y<6. && length(p.xz-vec2f(9.,43.))<16. {
   let reach=vec2f(n.x,n.z)*(1.8+2.17*p.y);
   let spread=vec2f(reach.y,-reach.x)*.731;
   let a=p.xz+reach+spread;
   let b=p.xz+reach-spread;
   let c=p.xz+reach*2.36;
   let bounceSun=.31*saltExposure(vec3f(a.x,.144,a.y))+
                 .31*saltExposure(vec3f(b.x,.144,b.y))+
                 .38*saltExposure(vec3f(c.x,.144,c.y));
   let openSide=sat(.42-.6*dot(n,normalize(vec3f(global.x*-1.,-.5,global.y*-1.))));
   let scale=(1.-smoothstep(4.1,6.,p.y))*(1.-smoothstep(11.,16.,length(p.xz-vec2f(9.,43.))));
   let returnLight=vec3f(1.479,1.24,1.053)*l.y*vec3f(.799,.797,.662);
   diffuseLight+=returnLight*smoothstep(.022,.94,p.y)*scale*openSide*bounceSun*(1.-n.y*n.y)*.416;
 }
 if i.m==12.||i.m==13. {
   // Powder fills the lower hemisphere. A broad backscattering lobe from
   // the cloth fibres picks up the open side of the plain, away from 07.
   let grazing=pow(sat(1.-nv),2.55);
   let facing=sat(.41+.63*dot(n,normalize(vec3f(-.59,.21,-.77))));
   diffuseLight+=vec3f(.061,.086,.102)*facing*(.51+.46*grazing);
   diffuseLight+=vec3f(.138,.089,.052)*sat(-n.y)*facing;
 }
 if ground {
   // The overhead receivers replace part of the blue sky. Evaluate the
   // broad cosine-weighted return and the low horizon seen by the grains.
   let coord=p.xz/(16.*f32(textureDimensions(skyMask).x))+.5;
   let factor=textureSampleLevel(skyMask,linearRepeat,clamp(coord,vec2f(.001),vec2f(.999)),0.).rg;
   let returned=vec3f(.604,.142,.078)*(vec3f(.056,.103,.142)+vec3f(1.39,1.23,.943)*l.y*.63);
   diffuseLight=max(vec3f(0.),diffuseLight-sky*factor.x*.87)+returned*factor.y;
   let horizon=vec3f(.030,.021,.008)*l.y*3.7*s.sun.w;
   diffuseLight+=horizon*(1.-sun)*(1.-.77*factor.x)*smoothstep(116.,187.,length(global));
 }
 if ground && length(global)<156. {
   let returned=textureSampleLevel(oxideReturn,linearRepeat,global/contactExtent+.5,0.).rgb;
   let falloff=1.-smoothstep(75.,151.,length(global));
   let factor=falloff*sat(dot(n,normalize(vec3f(-global.x*.17,57.,-global.y*.17))));
   // When a local capture is present it already contains part of this path.
   diffuseLight+=factor*(returned*(.39+.93*sun)-.42*bouncedPaint);
 }
 var col=(albedo*diffuseLight*ao+direct*(albedo*lambert+glint))*contact+emission;
 if p.x>85.&&p.x<108.&&p.y>21.88&&p.y<23.24&&p.z>84.8&&p.z<101.2&&!curved {
   let ray=reflect(d,n);
   let open=smoothstep(-.78,-.056,ray.y);
   let pale=vec3f(.434,.477,.461)*(.51+.49*sat(ray.z+.27));
   let red=vec3f(.242,.071,.028);
   let cold=vec3f(.076,.181,.217);
   let env=mix(pale,mix(red,cold,smoothstep(-.27,.57,ray.x)),open);
   let grazing=pow(1.-nv,3.7);
   let fresnel=spec*(.927+.53*(grit-.5))+.154*grazing;
   col+=env*fresnel*(.71+.29*sat(n.y))*select(.59,1.,p.y>22.24);
 }
 if i.m==3.||i.m==10.||i.m==2.||i.m==4.{
   let metal=select(select(.026,.007,i.m==2.),.155,i.m==3.||i.m==10.);
   let reflected=reflect(d,n);
   let viewFresnel=metal+(1.-metal)*pow(1.-nv,4.)*.39;
   let terrain=mix(vec3f(.053,.084,.127),vec3f(.534,.566,.53),smoothstep(33.,121.,length(global)));
   let skyReflection=mix(vec3f(.029,.084,.128),haze,exp(-max(0.,reflected.y)*9.));
   let lip=(s.settings.x-p.y)/max(.01,reflected.y);
   let overhead=smoothstep(.0,.24,reflected.y)*(1.-smoothstep(62.,112.,length(global+lip*reflected.xz)));
   let canopy=mix(skyReflection,vec3f(.291,.063,.021),overhead);
   let environment=mix(terrain,canopy,smoothstep(-roughness*.63,roughness*.63,reflected.y));
   let edge=pow(sat(dot(reflected,l)),36.)*sun*vec3f(1.45,1.14,.84);
   let occlusion=select(1.,.21+4.*spec,i.m==10.);
   col+=(environment+edge)*viewFresnel*occlusion*(.62+.36*grit)*ao*(1.-.83*smoothstep(140.,434.,dist));
 }
 if ground{
  // The clear sky is directional. Retain grain and relief inside long
  // cast shadows, where cosine-weighted ambient alone goes almost flat.
  let shade=sat(.49+.73*dot(n,normalize(vec3f(.949,.0,-.814))));
  let pockets=(grit-.5)*.163+(fine-.5)*.239+(mottled-.5)*.087;
  dust*=.14+.86*sun;
  col*=1.+(1.-sun)*(1.-smoothstep(15.,92.,dist))*(.83*(shade-.49)+pockets);
  let scale=max(length(du),length(dv));
  let pitting=fb(uv*vec2f(3.51,9.42)+mottled*.746);
  let pebbles=(pitting-.5)*.44+(noise(uv*27.2)-.5)*.19;
  let scattered=(1.-smoothstep(.08,.28,scale))*pebbles;
  let shield=smoothstep(.018,.138,scale)*(1.-smoothstep(.27,1.5,scale));
  let grainBand=(noise(uv*vec2f(17.57,4.19)+broad*1.46)-.5)*shield;
  col*=1.+(1.-sun)*(.32*grainBand+.36*(shade-.49));
  col*=1.+scattered*(1.-.58*sun);
  let sparkle=noise(floor(uv*187.+.24));
  let facets=smoothstep(.968,.997,sparkle)*smoothstep(.52,.71,grit);
  let gleam=(.017+.148*sun)*facets*(1.-smoothstep(.002,.009,pixel));
  if groundMode!=2u{col+=vec3f(.86,1.,.98)*gleam;}
  col+=vec3f(.075,.046,.025)*sun*pow(max(0.,dot(d,l)),8.);
 }
 // Exact line integral through an exponential layer, including downhill rays.
 let h0=max(0.,min(p.y,s.eye.y));
 let deltaHeight=abs(p.y-s.eye.y)*.009;
 let column=exp(-h0*.009)*select(1.,(1.-exp(-deltaHeight))/max(.0001,deltaHeight),deltaHeight>.0001);
 let opticalDepth=dist*(.000091+.000179*column)*smoothstep(0.,300.,dist)*s.sun.w;
 let mist=1.-exp(-opticalDepth)*(1.-smoothstep(6150.,8230.,dist));
 let air=mix(haze,vec3f(.034,.105,.147),1.-exp(-max(0.,d.y)*15.));
 // Only the unobstructed sky may contain the solar disc.
 let scattering=vec3f(.124,.086,.056)*pow(sat(dot(d,l)),17.);
 col=mix(col,air+scattering,sat(mist+dust*(1.-mist)));
 // Integrate sunlit drifting powder along the low section of the sightline.
 if s.eye.y<5.&&dist>3.&&d.y<.075{
  let powderLight=select(.23+.77*sun,1.,!ground);
  var veil=0.;
  let travel=min(dist,80.);
  for(var j=0;j<6;j++){
   let depth=(f32(j)+.5)*travel/6.;
   let u=s.eye.xyz+d*depth;
   let jitter=(noise(u.xz*.287)-.5)*travel*.118;
   let q=u+d*jitter;
   let wind=vec2f(t*1.32+sin(t*.41),t*.095+sin(t*.22)*2.);
   let coord=(q.xz-wind)*vec2f(.052,.46);
   let rolling=noise(coord)*.7+.3*noise(coord*2.7+vec2f(0.,q.y*.53));
   let gust=noise(q.xz*vec2f(.3,1.5)-wind*vec2f(.38,1.52)+q.y*1.5);
   let cloud=rolling*.82+.18*gust;
   let suspended=exp(-q.y*(1.99+1.37*gust))*(1.-smoothstep(-.005,.075,d.y));
   let particleLight=.23+.77*saltExposure(q);
   veil+=smoothstep(.48,.92,cloud)*suspended*particleLight;
  }
  col=mix(col,vec3f(.89,.827,.73),min(.30,veil*travel*.00583));
  // Salt blown from persistent lee deposits. Integrate a near-ground layer
  // only where the camera ray passes through it, including in front of tyres.
  if d.y<-.005{
   let wind=t*1.9+2.3*sin(t*.48);
   let entry=clamp((s.eye.y-.92)/(-d.y),.0,travel);
   var den=0.;
   for(var k=0;k<6;k++){
    let q=s.eye.xyz+d*mix(entry,travel,(f32(k)+.5)/6.);
    let source=exp(-abs(length(q.xz-vec2f(64,94))-35.)*.17)+exp(-length((q.xz-vec2f(14.82,40.8))*vec2f(.146,.39)));
    let f=vec2f(q.x*.29-wind*.29,q.z*.76+q.y*1.88);
    let eddy=noise(f)*.54+noise(f*2.13+vec2f(t*.32,0.))*.29+.17*noise(f*5.);
    den+=smoothstep(.33,.743,eddy)*exp(-q.y*4.29)*source;
   }
   let opacity=min(.445,den*(travel-entry)*.113);
   col=mix(col,vec3f(.695,.65,.53)*powderLight,opacity);
  }
 }
 return vec4f(col,1.);
}
@vertex fn screen(@builtin(vertex_index) j:u32)->@builtin(position) vec4f{
 return vec4f(f32((j<<1u)&2u)*2.-1.,f32(j&2u)*2.-1.,0.,1.);
}
fn sphere(d:vec3f,c:vec3f,r:f32)->f32{
 let b=dot(c,d);
 let h=b*b-dot(c,c)+r*r;
 return select(100.,b-sqrt(max(h,0.)),h>0.&&b>0.);
}
// Relief on the sunlit satellites. Each cell carries a recessed bowl, a
// raised rim and a varying ejecta radius. Its slope perturbs the normal.
fn impacts(uv:vec2f,frequency:f32,seed:f32)->vec3f{
 let coord=uv*frequency+seed;
 let cell=floor(coord);
 let rnd=noise(cell+vec2f(seed,.2));
 let center=.34+.32*vec2f(noise(cell+17.8),noise(cell+54.2));
 let axis=fract(coord)-center;
 let r=.082+.197*rnd*rnd;
 let q=length(axis)/r;
 let ejecta=exp(-((q-1.06)*(q-1.06))/.043);
 let crater=1.-smoothstep(.17,1.,q);
 let slope=(1.-smoothstep(.61,1.,q))*smoothstep(.13,.77,q)-.46*ejecta;
 return vec3f(normalize(axis+vec2f(.0001))*slope,.28*ejecta-.37*crater);
}
fn rockMoon(n:vec3f,moon:vec3f,j:i32)->vec3f{
 let axis=normalize(cross(moon,Y));
 let up=normalize(cross(axis,moon));
 let uv=vec2f(dot(n,axis),dot(n,up))+f32(j)*47.;
 let large=impacts(uv,2.51,6.);
 let small=impacts(uv,6.1,91.);
 let ridges=vec2f(fb(uv*19.),fb(uv*16.+.263))-.5;
 let slope=large.xy*.49+small.xy*.317+ridges*.45;
 let normal=normalize(n+axis*slope.x+up*slope.y);
 let incidence=max(0.,dot(normal,s.sun.xyz));
 let clamped=incidence/(.47+.61*sat(dot(-moon,n))+.35*incidence);
 let maria=smoothstep(.43,.68,fb(uv*3.26+n.zz*3.1));
 let shade=.36+.77*fb(uv*16.)+.34*fb(uv*6.)-.42*maria+large.z+small.z;
 let tint=select(vec3f(.81,.764,.667),vec3f(.628,.476,.367),j==0);
 return tint*(.011+clamped*.94)*shade*smoothstep(-.32,.021,dot(n,s.sun.xyz));
}
// Sample the pairs of meridians on a circle. The field stays continuous
// when a parcel of gas wraps around the back of the planet.
fn beltNoise(q:vec2f,rate:vec2f,warp:f32)->f32{
 let r=sqrt(max(.00001,1.-q.y*q.y));
 let c=vec2f(cos(q.x),sin(q.x))*rate.x*r;
 let v=q.y*rate.y;
 return .53*fb(vec2f(c.x,v)+warp)+.47*fb(vec2f(c.y,v+61.94)-warp*.82);
}
fn vortex(q:vec2f,origin:vec2f,size:vec2f,turn:f32)->vec3f{
 let dx=q.x-origin.x;
 let v=vec2f(atan2(sin(dx),cos(dx)),q.y-origin.y)/size;
 let r=length(v);
 let a=turn*exp(-r*r*1.02);
 let spin=mat2x2f(cos(a),sin(a),-sin(a),cos(a))*v;
 return vec3f(q+(spin-v)*size,r);
}
fn cloudBelts(n:vec3f,axis:vec3f,t:f32)->vec3f{
 let lat=dot(n,axis);
 let basis=normalize(cross(axis,vec3f(0,0,1)));
 let lon=atan2(dot(n,basis),dot(n,cross(basis,axis)))+t*.0013;
 let jet=.0051*sin(lat*43.)+.0036*cos(lat*92.);
 // A bounded shear lets the eddy keep its shape over many revolutions.
 let storm=vortex(vec2f(lon+jet*13.83*sin(.0037*t),lat),vec2f(.418,-.534),vec2f(.214,.092),5.64);
 let cell=vortex(storm.xy,vec2f(.12,-.184),vec2f(.124,.076),-4.86);
 let q=vortex(cell.xy,vec2f(.758,.084),vec2f(.183,.101),-3.92).xy;
 let curl=beltNoise(q,vec2f(4.31,13.76),.0);
 let knots=beltNoise(q,vec2f(14.67,46.41),2.19*(curl-.5));
 let plume=beltNoise(q,vec2f(46.09,139.12),3.41*(knots-.5));
 let shear=.067*(curl-.5)+.062*(knots-.5)+.017*(plume-.5);
 let band=q.y+shear;
 let coarse=noise(vec2f(4.7,band*14.))*.519+noise(vec2f(4.7,band*37.))*.281;
 let fine=noise(vec2f(4.7,band*149.))*.14+.062*knots+.074*plume;
 let cirrus=smoothstep(.48,.697,knots*.42+plume*.58);
 let rose=smoothstep(.55,.84,noise(vec2f(17.73,band*11.3)));
 let base=mix(vec3f(.211,.138,.11),vec3f(.304,.12,.056),rose);
 var tone=mix(base,vec3f(.976,.854,.704),smoothstep(.243,.742,coarse+fine));
 let v=storm.z+.36*(knots-.5)+.184*(plume-.5);
 let wall=smoothstep(.41,.86,v)*(1.-smoothstep(.849,1.37,v));
 let ochre=vec3f(.735,.289,.092)*(.94+.117*sin(v*22.+plume*5.61));
 tone=mix(tone,ochre,(1.-smoothstep(.33,.964,v))*.873);
 tone=mix(tone,vec3f(1.,.937,.768),wall*.475+.221*(1.-smoothstep(.17,.89,cell.z)));
 tone=mix(tone,vec3f(1.06,.948,.826),cirrus*.59);
 return tone*(.769+.43*plume+.138*(knots-.5));
}
const giantRadius=.169;
const ringScale=.18178/giantRadius;
// The observer and the light ray use the same ring density. Distances
// are measured relative to the equatorial radius, including narrow gaps.
fn ringDensity(r:f32)->f32{
 let fine=noise(vec2f(1.,r*418.))*.57+noise(vec2f(.17,r*1483.))*.43;
 let gap=smoothstep(.00174,.00339,abs(r-.325))*
   (.48+.52*smoothstep(.0007,.0013,abs(r-.348)))*
   (.69+.31*smoothstep(.00036,.0014,abs(r-.256)));
 let inner=smoothstep(.212,.279,r);
 let outer=1.-smoothstep(.36,.386,r);
 let spokes=.079*sin(r*278.)+.057*sin(r*926.)+.035*sin(r*174.);
 let ice=.192+.473*fine+.117*smoothstep(.264,.272,r)+spokes;
 return sat(ice*inner*outer*gap);
}
// Integrate a narrow strip of ice rather than sampling one spoke. The filter
// follows the apparent width of a pixel or the cone of the finite sun.
fn ringStrip(r:f32,radius:f32)->f32{
 let span=clamp(radius,.00012,.0176);
 let core=ringDensity(r)*.307;
 let front=ringDensity(r-.371*span)+ringDensity(r+.371*span);
 let back=ringDensity(r-.757*span)+ringDensity(r+.757*span);
 return core+.236*front+.1105*back;
}

@fragment fn sky(@builtin(position) pos:vec4f)->@location(0) vec4f{
 let aspect=s.right.w/s.up.w;
 let xy=pos.xy/s.center.w-vec2f(aspect,1.)-s.jitter.xy*vec2f(aspect,-1.);
 let d=normalize(s.forward.xyz+s.right.xyz*xy.x*s.up.w-s.up.xyz*xy.y*s.up.w);
 let t=s.eye.w;
 let y=max(0.,d.y);
 let thickness=exp(-y*17.5/s.sun.w);
 var col=mix(vec3f(.0014,.03,.061),vec3f(.024,.093,.124),exp(-y*2.15));
 col=mix(col,haze,thickness);
 let c=normalize(vec3f(-.875+.034*sin(t*.001),.465,-.441));
 let axis=normalize(vec3f(.26,.96,-.29));
 let planet=sphere(d,c,giantRadius);
 var space=vec3f(0.);
 if planet<99.{
  let n=normalize(d*planet-c);
  let lat=dot(n,axis);
  let color=cloudBelts(n,axis,t);
  let elevation=dot(axis,s.sun.xyz);
  let projected=-giantRadius*lat/select(elevation,.0001,abs(elevation)<.0001);
  let crossing=length(giantRadius*n+projected*s.sun.xyz);
  let sunCone=.0079*abs(projected)*ringScale/max(.014,abs(elevation));
  let shadowBand=ringStrip(crossing*ringScale,sunCone);
  let cosine=dot(n,s.sun.xyz);
  let transmission=exp(-shadowBand*.217/max(.018,abs(elevation)));
  let light=max(0.,cosine)*select(1.,transmission,projected>0.);
  let rim=pow(1.-sat(dot(n,-d)),3.);
  let upperHaze=vec3f(.156,.326,.462)*rim*(.129+light);
  space=color*(.009+light*.907)+upperHaze;
  space+=vec3f(.034,.078,.124)*exp(-abs(cosine)*19.)*(.33+rim*.59);
  col*=.829;
 }
 let normalRay=dot(d,axis);
 let hit=dot(c,axis)/select(normalRay,.0001,abs(normalRay)<.0001);
 let pt=hit*d-c;
 let r=length(pt)*ringScale;
 let pixelRadius=.48*fwidth(r);
 if hit>0.&&hit<planet&&r>.212&&r<.386{
  let density=ringStrip(r,pixelRadius);
  let shadowDepth=-dot(pt,s.sun.xyz);
  let radius=length(pt+s.sun.xyz*shadowDepth);
  let penumbra=.0016+.009*abs(shadowDepth);
  let shadow=smoothstep(giantRadius-penumbra,giantRadius+penumbra,radius);
  let lit=select(.49,mix(.026,.49,shadow),shadowDepth>0.);
  let granules=mix(vec3f(.717,.529,.429),vec3f(1.,.913,.776),smoothstep(.15,.62,density));
  let opacity=1.-exp(-density*.55/max(.044,abs(normalRay)));
  space=mix(space,granules*lit,opacity);
 }
 for(var j=0;j<3;j++){
 let moon=normalize(vec3f(.045*sin(t*.0018),.033*sin(t*.0011),0.)+select(select(normalize(vec3f(-.68,.71,-.822)),normalize(vec3f(-.539,.513,-.87)),j==1),normalize(vec3f(-.33,.36,-1)),j==2));
 let m=sphere(d,moon,select(select(.043,.012,j==1),.029,j==2));
 if m<90.{
  let n=normalize(d*m-moon);
  space=rockMoon(n,moon,j);
  col*=.73;
 }}
 let cloudPlane=d.xz/(y+.087)+s.eye.xz*.000327;
 let stratus=cloudPlane*vec2f(1.78,3.68)+vec2f(.0021*t,.00041*t);
 let weave=fb(stratus*.44);
 let cirrus=fb(stratus*vec2f(.85,2.41)+weave*1.67);
 let painted=.62*weave+.38*cirrus;
 let look=sat(dot(d,s.sun.xyz));
 let scattering=vec3f(.0035,.0076,.0081)*pow(look,6.)*(1.-thickness);
 let stretch=fb(stratus*vec2f(.81,.67)+.46*cirrus);
 let thread=fb(stratus*vec2f(4.7,17.)+vec2f(.82*cirrus,5.*stretch+4.*weave));
 let veil=smoothstep(.522,.822,painted+.089*(thread-.5));
 let high=vec3f(.008,.0121,.0135)*veil*(1.-thickness)*(.38+.69*look);
 let lift=vec3f(.029,.024,.018)*forwardLobe(look,.581);
 col+=lift*.628*veil*(1.-thickness);
 space*=1.-.115*veil;
 return vec4f(col+space*(1.-thickness)*.68+glow(d)+scattering+high,1.);
}

// Work in scene-linear radiance through MSAA resolve. Only the final lens pass
// maps to display values, retaining energy from subpixel specular highlights.
@group(0) @binding(9) var incident:texture_2d<f32>;
@group(0) @binding(10) var bright:texture_2d<f32>;
@group(0) @binding(11) var clampFilter:sampler;
@fragment fn gather(@builtin(position) pos:vec4f)->@location(0) vec4f{
 let size=vec2f(textureDimensions(incident));
 let center=pos.xy*4./size;
 var sum=vec3f(0.);
 for(var j=0;j<4;j++){
  let step=vec2f(f32(j&1),f32(j>>1))*2.-1.;
  let ray=textureSampleLevel(incident,clampFilter,center+step/size,0.).rgb;
  sum+=max(ray-vec3f(.51),vec3f(0.));
 }
 return vec4f(sum*.25,1.);
}
@group(0) @binding(12) var cameraDepth:texture_depth_multisampled_2d;
fn linearZ(p:vec2i)->f32{
 return .045/max(1e-7,textureLoad(cameraDepth,p,0));
}
// A pair of opposing horizons cancels on planar slopes. Ignore occluders
// outside the local metric radius so distant silhouettes do not bleed.
fn horizon(p:vec2i,delta:vec2i,z:f32,span:f32,range:f32)->f32{
 let gap=z-linearZ(clamp(p+delta,vec2i(0),vec2i(textureDimensions(cameraDepth))-1));
 return gap*inverseSqrt(span*span+gap*gap)*(1.-smoothstep(range*.3,range,abs(gap)));
}
fn ambientVisibility(p:vec2i,height:f32)->f32{
 let z=linearZ(p);
 if z>480.{return 1.;}
 let pixel=2.*s.up.w*z/height;
 let range=clamp(.091*z,.29,4.);
 let radius=clamp(.29*range/pixel,2.,32.);
 var obscured=0.;
 for(var k=0;k<4;k++){
   let phi=.785398*f32(k);
   let dir=vec2f(cos(phi),sin(phi));
   let a=vec2i(round(dir*max(1.,radius*.24)));
   let b=vec2i(round(dir*radius));
   let sa=length(vec2f(a))*pixel;
   let sb=length(vec2f(b))*pixel;
   let small=horizon(p,a,z,sa,range)+horizon(p,-a,z,sa,range);
   let large=horizon(p,b,z,sb,range)+horizon(p,-b,z,sb,range);
   obscured+=.63*max(0.,small-.075)+.37*max(0.,large-.075);
 }
 return 1.-min(.54,obscured*.154)*(1.-smoothstep(170.,480.,z));
}
@group(0) @binding(13) var history:texture_2d<f32>;
struct FilmResult{@location(0) display:vec4f,@location(1) memory:vec4f}
// Reproject the linear signal before film response. Depth prevents a newly
// uncovered wall from inheriting the foreground, and local bounds reject
// highlights that move independently of their geometry.
fn accumulate(uv:vec2f,p:vec2i,z:f32,res:vec2f,rgb:vec3f,ao:f32)->vec3f{
 if s.settings.y<=0.{return rgb;}
 let ndc=(uv-.5)*vec2f(2.,-2.);
 let dir=s.forward.xyz+s.right.xyz*(ndc.x*s.right.w)+s.up.xyz*(ndc.y*s.up.w);
 let point=dir*z+(s.eye.xyz-s.prevEye.xyz);
 let depth=dot(point,s.prevForward.xyz);
 let project=vec2f(dot(point,s.prevRight.xyz)/s.prevRight.w,dot(point,s.prevUp.xyz)/s.prevUp.w);
 let prev=project/max(depth,.0001)*vec2f(.5,-.5)+.5;
 if depth<.045||any(prev<=vec2f(0.))||any(prev>=vec2f(1.)){return rgb;}
 let old=textureSampleLevel(history,clampFilter,prev,0.);
 let error=abs(old.w-min(60000.,depth))/max(.3,min(60000.,depth));
 let confidence=1.-.81*smoothstep(.045,.48,error);
 var lo=rgb;
 var hi=rgb;
 var neighbours=vec3f(0.);
 for(var k=0;k<4;k++){
   let axis=select(vec2i(1,0),vec2i(0,1),k>1);
   let q=clamp(p+select(-axis,axis,(k&1)==0),vec2i(0),vec2i(res)-1);
   let c=textureLoad(incident,q,0).rgb*ao;
   neighbours+=c*.25;
   lo=min(lo,c);
   hi=max(hi,c);
 }
 let pad=(hi-lo)*.051+vec3f(.0006);
 let first=clamp(old.rgb,lo-pad,hi+pad);
 let change=length(first-rgb)/(.047+length(rgb));
 let motion=length((prev-uv)*res);
 let release=1.-.69*smoothstep(.064,.6,change)*smoothstep(.9,6.,motion);
 let filtered=mix(rgb,first,s.settings.y*confidence*release);
 let definition=(rgb-neighbours)*(.071+.087*smoothstep(.018,.15,length(hi-lo)));
 return clamp(filtered+definition,lo,hi);
}
@fragment fn lens(@builtin(position) pos:vec4f)->FilmResult{
 let resolution=vec2f(textureDimensions(incident));
 let uv=pos.xy/resolution;
 var col=textureLoad(incident,vec2i(pos.xy),0).rgb;
 let indirect=1.-smoothstep(.19,.93,dot(col,vec3f(.3,.6,.1)));
 let ao=mix(1.,ambientVisibility(vec2i(pos.xy),resolution.y),.29+.71*indirect);
 let depth=linearZ(vec2i(pos.xy));
 col=accumulate(uv,vec2i(pos.xy),depth,resolution,col*ao,ao);
 let memory=vec4f(col,min(60000.,depth));
 var spread=textureSampleLevel(bright,clampFilter,uv,0.).rgb*.15;
 
 for(var j=0;j<12;j++){
   let angle=f32(j)*2.39996;
   let radius=1.15+f32(j)*.72;
   let offset=vec2f(cos(angle),sin(angle))*radius/resolution*resolution.y/1080.;
   spread+=textureSampleLevel(bright,clampFilter,uv+offset,0.).rgb*.071;
 }
 let off=uv-.5;
 col=(col+.144*spread)*(1.-.19*dot(off,off));
 return FilmResult(film(col,pos.xy),memory);
}
