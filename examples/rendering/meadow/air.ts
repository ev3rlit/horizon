import { wgsl } from '@everlight/rendering'
export const common = wgsl`
fn hash2(p:vec2f)->f32 {
  var v=fract(p.xyx*vec3f(.1031,.103,.0973));
  v+=vec3f(dot(v,v.yzx+33.33));
  return fract((v.x+v.y)*v.z);
}
fn noise(p:vec2f)->f32 {
  let j=floor(p);
  let a=fract(p);
  let b=a*a*(3.-2.*a);
  return mix(mix(hash2(j),hash2(j+vec2f(1,0)),b.x),
    mix(hash2(j+vec2f(0,1)),hash2(j+1.),b.x),b.y);
}
fn fbm(p:vec2f)->f32 {
  var q=p;
  var gain=.516;
  var s=0.;
  for(var k=0;k<5;k++){
    s+=gain*noise(q);
    q=vec2f(1.54*q.x+1.31*q.y,1.54*q.y-1.31*q.x)+7.3;
    gain*=.51;
  }
  return s;
}
fn horizon(ray:vec3f)->vec3f {
  let haze=vec3f(.66,.643,.634)+vec3f(.145,.13,.093)*saturate(.36-ray.x);
  return mix(haze,vec3f(.71,.784,.801)+.052*saturate(-ray.x),smoothstep(-.035,.105,ray.y));
}
fn aerial(rgb:vec3f,rel:vec3f)->vec3f {
  let d=length(rel);
  let ray=rel/max(d,.001);
  let k=1.-exp(-d*(.00062+.00019*max(0.,-ray.x)));
  return mix(rgb,mix(vec3f(.485,.546,.62),horizon(ray),k),k);
}
`
export const sky = wgsl`
fn kernel(id:vec3u)->Out {
  let uv=(vec2f(id.xy)+.5)/view.outputSize;
  let along=view.inverseViewProjection*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),1.,1.);
  let ray=normalize(along.xyz)*vec3f(1,1,-1);
  let sun=normalize(vec3f(-1,.39,.225));
  let forward=max(0.,dot(ray,sun));
  let elevation=max(.0,ray.y);
  let blue=mix(vec3f(.25,.558,.776),vec3f(.077,.267,.533),smoothstep(.31,.92,elevation));
  var color=mix(horizon(ray),blue,smoothstep(.014,.501,elevation));
  let glare=pow(forward,3.8);
  color+=vec3f(.36,.275,.145)*glare+vec3f(.77,.64,.47)*pow(forward,36.);
  if(ray.y>.005){
    let p=ray.xz/(.025+elevation)*vec2f(1.58,3.52);
    let cirrus=fbm(p+fbm(p*.84)*.8);
    let cloud=smoothstep(.50,.91,cirrus)*smoothstep(0.,.07,elevation)*(.104+.105*glare);
    color=mix(color,vec3f(1.,.917,.839),cloud);
  }
  return Out(vec4f(color,1.));
}
`
export const landFunctions = wgsl`
fn field(p:vec2f)->vec4f {
  return textureSampleLevel(surveyMap,tiled,(p+.5)/2048.+.5,0.);
}
fn clip(rel:vec3f)->vec4f {
  return view.viewProjection*vec4f(rel.x,rel.y,-rel.z,1.);
}
fn breeze(p:vec2f)->f32 {
  let t=u.eye.w;
  let flow=sin(dot(p,vec2f(.42,.17))-t*1.67+1.6*sin(p.y*.71+t*.8));
  return (.42+.47*flow+.17*sin(p.x*1.85+p.y*2.4-t*3.05)+.1*sin(p.y*5.+t*4.7))*u.facing.z;
}
`

export const hills = wgsl`
struct LandOut {
  @builtin(position) position:vec4f,
  @location(0) rel:vec3f,
}
@vertex
fn vertex(@builtin(vertex_index) index:u32)->LandOut {
  let i=index/6u;
  let k=index%6u;
  let corner=vec2f(select(0.,1.,k==1u||k==3u||k==4u),select(0.,1.,k==2u||k==4u||k==5u));
  let f=(vec2f(f32(i%384u),f32(i/384u))+corner)/192.-1.;
  let snapped=floor(u.eye.xz);
  let p=snapped+f*(152.+f*f*(820.+f*f*4192.));
  let h=field(p).x;
  let rel=vec3f(p.x,h,p.y)-u.eye.xyz;
  return LandOut(clip(rel),rel);
}
@fragment
fn fragment(in:LandOut)->Out {
  let p=in.rel.xz+u.eye.xz;
  let data=field(p);
  let d=length(in.rel);
  let slope=field(p+vec2f(1,0)).x-field(p-vec2f(1,0)).x;
  let light=clamp(.83+.43*slope,.43,1.27);
  let shadow=field(p+vec2f(-14.,3.)).x>data.x+5.6;
  let width=max(.05,length(fwidth(p)));
  let corn=noise(p*.43+29.5);
  let close=noise(p*5.64);
  let dense=fbm(p*.104);
  let dry=saturate(data.z+.61*(corn-.5)+.94*(dense-.5));
  let warm=mix(vec3f(.286,.308,.147),vec3f(.716,.541,.291),dry);
  let sun=mix(vec3f(.51,.57,.61),vec3f(1.04,1.,.97),select(data.y,0.,shadow));
  let mottled=.68+.31*corn+.25*dense+(close-.5)*.31/(1.+width);
  var grass=warm*sun*mottled*light*(.94+.085*breeze(p));
  grass*=.41+.59*smoothstep(3.,64.,d);
  let forest=mix(vec3f(.143,.146,.089),vec3f(.32,.301,.17),close);
  grass=mix(grass,forest*light,saturate(data.w*1.75));
  if(d<35.){grass*=mix(.47+.71*lightGap(in.rel,.05),1.,smoothstep(12.,34.,d));}
  return Out(vec4f(aerial(grass,in.rel),1.));
}
`

export const develop = wgsl`
fn kernel(id:vec3u)->Out {
  let uv=(vec2f(id.xy)+.5)/view.outputSize;
  let center=textureSampleLevel(exposure,glass,uv,0.).rgb;
  let d=.52/view.outputSize;
  let edges=textureSampleLevel(exposure,glass,uv+d,0.).rgb+
    textureSampleLevel(exposure,glass,uv-d,0.).rgb+
    textureSampleLevel(exposure,glass,uv+d*vec2f(1,-1),0.).rgb+
    textureSampleLevel(exposure,glass,uv+d*vec2f(-1,1),0.).rgb;
  let rgb=mix(center,edges*.25,.62);
  let grain=(hash2(vec2f(id.xy))-.5)*.016;
  let lens=1.-.31*dot(uv-.5,uv-.5);
  return Out(vec4f(rgb*lens+grain,1.));
}
`
