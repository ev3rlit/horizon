import { atmosphere } from './dream'
import { wgsl } from '@everlight/rendering'

// Develop the two preintegrated banks only on a power edit. B identifies
// the lot's supply, RG store night and extra shift responses. The original
// painting provides colour and interior detail, never a radiometric input.
export const energize = wgsl`
fn kernel(id:vec3u)->Out{
 let xy=vec2i(id.xy);
 let base=textureLoad(artwork,xy,0).rgb;
 let f=textureLoad(feed,xy,0).rgb;
 let marker=textureLoad(flags,xy,0).r;
 var gain=u.grid.x;
 if(f.b>.5){gain=u.grid.y;}
 if(f.b>.833){gain=u.grid.z;}
 let window=smoothstep(.0,.12,marker)*smoothstep(.0,.09,f.r);
 let dark=vec3f(.029,.051,.091);
 let exposure=mix(.78,1.18,smoothstep(.12,.76,f.r));
 var c=mix(base,mix(dark,base*exposure,gain),window);
 let glass=vec3f(.73,.92,1.13);
 let amber=vec3f(1.11,.87,.61);
 let floorHue=sin(floor(f32(xy.y)/20.)*2.79+floor(f32(xy.x)/104.)*1.3);
 let tint=mix(glass,amber,smoothstep(.48,.96,floorHue+base.r-base.b));
 c+=gain*(tint*f.g*u.grid.w*1.25+glass*f.r*(1.-window)*.69);
 return Out(vec4f(c,1.));
}
`
// Isolate small bright sources before integrating the broad lens halo.
export const highlights = wgsl`
fn kernel(id:vec3u)->Out{
 let uv=(vec2f(id.xy)+.5)/vec2f(428.,241.);
 var sum=vec3f(0.);
 for(var y=0;y<4;y++){
  for(var x=0;x<4;x++){
   let p=uv+(vec2f(f32(x),f32(y))-1.5)/vec2f(1712.,962.);
   let a=textureSampleLevel(facades,glass,p,0.).rgb;
   let window=textureSampleLevel(flags,glass,p,0.).r;
   let energy=max(max(a.r,a.b),a.g);
   sum+=a*(smoothstep(.51,.97,energy)+.48*smoothstep(.15,.52,window)*smoothstep(.21,.64,energy));
  }
 }
 return Out(vec4f(sum*.0625,1.));
}
`

export const expose = wgsl`
fn glow(p:vec2f)->vec3f { return textureSampleLevel(shine,glass,p,0.).rgb; }
${atmosphere}
fn kernel(id:vec3u)->Out{
 let uv=(vec2f(id.xy)+.5)/view.outputSize;
 let size=vec2f(1712.,962.);
 let p=uv*size-vec2f(39.,0.);
 let t=u.clock.x;
 let delta=vec2f(.34)/size;
 let d=delta*vec2f(-1.,1.);
 let c0=textureSampleLevel(facades,glass,uv-delta,0.).rgb;
 let c1=textureSampleLevel(facades,glass,uv+delta,0.).rgb;
 let c2=textureSampleLevel(facades,glass,uv-d,0.).rgb;
 let c3=textureSampleLevel(facades,glass,uv+d,0.).rgb;
 var c=(c0+c1+c2+c3)*.25;
 // A small radial shift at the edges of the lens softens high-contrast
 // vertical mullions without blurring the whole frame.
 let fringe=(uv-.5)*.64/size;
 c.r=mix(c.r,textureSampleLevel(facades,glass,uv+fringe,0.).r,.32);
 c.b=mix(c.b,textureSampleLevel(facades,glass,uv-fringe,0.).b,.32);
 let m=textureSampleLevel(flags,glass,uv,0.).rgb;
 let zone=textureLoad(flags,vec2i(uv*size*2.),0).r;
 let lamp=smoothstep(.035,.42,m.r);
 let dimmer=suite(zone,t);
 // Exposed ceiling fixtures have headroom above the diffuse cladding.
 c*=1.+lamp*.48;
 c*=1.-.68*dimmer;
 let signal=min(m.g,m.b);
 let blue=vec3f(.12,.36,1.);
 c+=vec3f(.23,.72,1.78)*signal*u.clock.y;
 let sill=(p-vec2f(1161.,511.))/vec2f(16.,5.);
 c+=blue*exp(-dot(sill,sill))*.42*u.clock.z;

 // A distant flight crosses the clear strip of sky in just over four minutes.
 if(p.y<105.){
   let x=fract(.19+t/266.)*1840.-105.;
   let plane=p-vec2f(x,74.-.029*x);
   let flash=pow(.5+.5*cos(5.92*t),19.);
   c+=vec3f(.88,.91,1.)*(.5+.5*flash)*(exp(-dot(plane,plane)*.98)+.18*exp(-dot(plane,plane)*.075));
   let tail=plane+vec2f(3.,.36);
   c+=vec3f(.81,.10,.07)*exp(-dot(tail,tail)*1.2)*(.41+.45*flash);
 }
 let blink=pow(.5+.5*cos(t*2.44+floor(p.x*.013)),5.);
 c+=max(m.b-m.g,0.)*vec3f(.97,.14,.13)*blink;
 let road=(p-vec2f(1216.,456.))/vec2f(208.,272.);
 if(all(road>vec2f(0.))&&all(road<vec2f(1.))){
   let cars=textureSampleLevel(flow,glass,road,0.).rgb;
   c*=1.-.55*max(m.g-m.b,0.)*smoothstep(.16,.8,cars.r);
   c+=cars*max(m.g-m.b,0.)*vec3f(1.52,1.,1.39);
 }
 let surface=textureSampleLevel(optics,glass,uv,0.).rgb;

 let power=circuit(p,t);
 c*=mix(1.,power,max(lamp,smoothstep(.36,.95,max(c.r,c.b))));
 if(surface.g>.02 && u.effects.z>0.){
   c+=return_light(surface,p,t)*(1.-.62*lamp);
 }
 if(surface.r>.001 && u.effects.y>0.){c=valley(c,p,surface.r,t);}
 // Narrow lens diffusion, a short horizontal glint, and a weaker
 // long tail. Keep the direct response and scattered light distinct.
 let h=vec2f(2.5,0.)/size;
 let v=vec2f(0.,2.5)/size;
 let a=h+v;
 let b=h-v;
 let core=glow(uv);
 let shoulder=glow(uv+h)+glow(uv-h)+glow(uv+v)+glow(uv-v);
 let wing=glow(uv+3.*a)+glow(uv-3.*a)+glow(uv+3.*b)+glow(uv-3.*b);
 let ray=glow(uv+4.*h)+glow(uv-4.*h);
 let bloom=.26*core+.068*shoulder+.038*wing+.044*ray;
 let scatter=1.-.8*smoothstep(.13,.53,dot(bloom,vec3f(.25,.64,.11)));
 c+=power*bloom*vec3f(.83,.98,1.09)*scatter*(1.-.59*dimmer);
 // Relative linear exposure. The painted plate is display-referred and has
 // no absolute calibration. Keep bright fixtures unclipped through diffusion.
 let linear=c*c;
 let energy=max(max(c.r,c.g),c.b);
 let shineWeight=smoothstep(.69,1.44,energy);
 return Out(vec4f(linear,1.),vec4f(linear*shineWeight*shineWeight,1.));
}
`
// Exposure, highlight diffusion, colour separation, tint. Positive tints
// grade towards indigo. Negative tints interpolate from amber to copper.
export const looks = {
  midnight: { label: '미드나이트', grade: [0.65, 0.193, 0.91, 0.29] },
  dream: { label: '잔광', grade: [0.71, 0.47, 0.52, 0.74] },
  pop: { label: '시티팝', grade: [0.68, 0.22, 1.31, 1.18] },
  amber: { label: '앰버', grade: [0.67, 0.26, 0.89, -1] },
  copper: { label: '코퍼', grade: [0.69, 0.325, 1.05, -2] },
  neutral: { label: '기본', grade: [1, 0, 0, 0] },
}
export type Look = keyof typeof looks
export const defaultLook: Look = 'dream'
export const film = wgsl`
fn noise(p:vec2f)->f32{
 var a=fract(p.xyx*vec3f(.1031,.103,.0973));
 a+=vec3f(dot(a,a.yzx+33.33));
 return fract((a.x+a.y)*a.z);
}
fn moonlight(raw:vec3f,halo:vec3f,stock:vec4f)->vec3f{
 let c=sqrt(raw);
 let amount=stock.z;
 let warm=smoothstep(.006,.19,c.r-c.b);
 let cool=smoothstep(.015,.29,c.b-c.r);
 let lamps=smoothstep(.17,.9,max(c.r,c.b));
 let gold=vec3f(1.48,.79,.39);
 let ice=vec3f(.42,1.16,1.34);
 let tint=mix(vec3f(.98,.85,1.04),gold,warm);
 let pigment=mix(tint,ice,cool);
 let shade=vec3f(.35,.7,1.06);
 let peak=smoothstep(.64,1.36,max(max(c.r,c.b),c.g));
 let light=raw*(.91+1.69*peak*peak)*mix(vec3f(1.),mix(shade,pigment,lamps),amount);
 let air=halo*vec3f(.58,1.,1.53);
 return max(vec3f(0.),light+air*stock.y);
}
// Grade the print by tonal range. Keep red warning lamps and a few cool
// electric signs distinct from the warm glass, without changing the source.
fn tungsten(raw:vec3f,halo:vec3f,stock:vec4f)->vec3f{
 let c=sqrt(raw);
 let rose=clamp(-stock.w-1.,0.,1.);
 let y=dot(c,vec3f(.21,.68,.11));
 let vivid=smoothstep(.02,.24,c.b-c.r);
 let practical=smoothstep(.01,.18,c.r-c.b);
 let shade=mix(vec3f(1.14,.65,.58),vec3f(1.17,.46,.81),rose);
 let brass=mix(vec3f(2.38,.74,.115),vec3f(2.19,.49,.245),rose);
 let cream=mix(vec3f(1.54,1.04,.69),vec3f(1.72,.94,.66),rose);
 let flame=mix(cream,brass,clamp(vivid*.83+practical,0.,1.));
 let tint=mix(shade,flame,smoothstep(.05,.40,y));
 let neon=smoothstep(.23,.58,c.b-c.r)*smoothstep(.57,1.14,c.b);
 let red=smoothstep(.10,.4,c.r-c.g);
 let peak=smoothstep(.62,1.33,max(max(c.r,c.b),c.g));
 let glass=mix(raw,vec3f(y*y)*tint,stock.z*(1.-.98*neon)*(1.-.97*red));
 let glow=dot(halo,vec3f(.2,.61,.19))*mix(vec3f(2.36,.80,.18),vec3f(2.17,.46,.28),rose);
 return max(vec3f(0.),glass*(.88+1.96*peak*peak)+glow*stock.y);
}
fn kernel(id:vec3u)->Out{
 let uv=(vec2f(id.xy)+.5)/view.outputSize;
 let edge=uv-.5;
 let vignette=dot(edge,edge);
 let raw=textureLoad(negative,vec2i(id.xy),0).rgb;
 let halo=textureLoad(diffusion,vec2i(id.xy),0).rgb;
 var c=sqrt(raw);
 if(u.stock.y==0.){
   c=(c-.087)*1.092+.082;
   c=min(c,vec3f(.81))+.22*(1.-exp(-max(c-.81,vec3f(0.))*6.4));
   c*=1.-.12*vignette;
   c+=vec3f(.009,.002,.001)*(1.-smoothstep(170.,335.,uv.y*962.));
 }else{
   var x=vec3f(0.);
   if(u.stock.w<0.){
     x=tungsten(raw,halo,u.stock);
   }else{
     x=moonlight(raw,halo,u.stock);
   }
   let density=u.stock.x*(1.-.74*vignette)*(1.-.36*smoothstep(.68,1.,uv.y));
   let e=x*density;
   // Shoulder before display encoding. Bright windows retain their hue until
   // the very top of the response, where the individual channels converge.
   c=sqrt((e*(1.67*e+.34))/(e*(1.65*e+1.)+.53));
   let shadow=1.-smoothstep(.04,.34,c.g);
   if(u.stock.w<0.){
     c+=vec3f(.019,.012,.025)*shadow;
   }else{
     c+=vec3f(.009,.014,.035)*shadow;
     c+=vec3f(.061,-.016,.069)*u.stock.w*smoothstep(.065,.42,c.b)*shadow;
   }
 }
 let grain=(noise(vec2f(id.xy))-.5)*(.008+.018*smoothstep(.09,.39,c.g));
 return Out(vec4f(c+grain,1.));
}
`
