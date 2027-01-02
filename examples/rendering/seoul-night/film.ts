import { wgsl } from '@everlight/rendering'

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

export const film = wgsl`
fn glow(p:vec2f)->vec3f { return textureSampleLevel(shine,glass,p,0.).rgb; }
fn noise(p:vec2f)->f32{
 var a=fract(p.xyx*vec3f(.1031,.103,.0973));
 a+=vec3f(dot(a,a.yzx+33.33));
 return fract((a.x+a.y)*a.z);
}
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
 let phase=fract((zone-.5647)*2.44+t*.012);
 let office=smoothstep(.008,.024,phase)*(1.-smoothstep(.12,.135,phase));
 let dimmer=office*step(.56,zone);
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
   c+=cars*max(m.g-m.b,0.)*.90;
 }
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
 c+=bloom*vec3f(.83,.98,1.09)*scatter*(1.-.59*dimmer);
 let edge=uv-.5;
 c=(c-.087)*1.092+.082;
 c=min(c,vec3f(.81))+.22*(1.-exp(-max(c-.81,vec3f(0.))*6.4));
 c*=1.-.12*dot(edge,edge);
 c+=vec3f(.009,.002,.001)*(1.-smoothstep(170.,335.,p.y));
 let grain=(noise(vec2f(id.xy))-.5)*(.011+.029*smoothstep(.09,.39,c.g));
 return Out(vec4f(c+grain,1.));
}
`
