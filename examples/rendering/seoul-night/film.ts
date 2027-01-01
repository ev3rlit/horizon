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
   sum+=a*smoothstep(.41,.91,max(a.g,max(a.r,a.b)));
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
 let delta=vec2f(.35)/size;
 let d=delta*vec2f(-1.,1.);
 let c0=textureSampleLevel(facades,glass,uv-delta,0.).rgb;
 let c1=textureSampleLevel(facades,glass,uv+delta,0.).rgb;
 let c2=textureSampleLevel(facades,glass,uv-d,0.).rgb;
 let c3=textureSampleLevel(facades,glass,uv+d,0.).rgb;
 var c=(c0+c1+c2+c3)*.25;
 let m=textureSampleLevel(flags,glass,uv,0.).rgb;
 let zone=textureLoad(flags,vec2i(uv*size*2.),0).r;
 let phase=fract(zone+t*.012);
 let office=smoothstep(.008,.024,phase)*(1.-smoothstep(.12,.135,phase));
 c*=1.-.59*office*step(.04,zone);
 let signal=min(m.g,m.b);
 let blue=vec3f(.12,.36,1.);
 c+=vec3f(.26,.69,1.65)*signal*u.clock.y;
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
   c+=cars*max(m.g-m.b,0.)*1.06;
 }
 let near=vec2f(3.,0.)/size;
 let high=vec2f(0.,3.)/size;
 let far=vec2f(11.,11.)/size;
 let other=far*vec2f(-1.,1.);
 let bloom=.26*glow(uv)+.085*(glow(uv+near)+glow(uv-near)+glow(uv+high)+glow(uv-high))+
 .04*(glow(uv+far)+glow(uv-far)+glow(uv+other)+glow(uv-other));
 // Small, intense lamps scatter. Large bright surfaces retain their texture.
 let scatter=1.-.85*smoothstep(.18,.48,dot(bloom,vec3f(.27,.58,.15)));
 c+=bloom*vec3f(.70,.89,1.09)*scatter;
 let edge=uv-.5;
 c=(c-.063)*1.064+.061;
 c=min(c,vec3f(.79))+.21*(1.-exp(-max(c-.79,vec3f(0.))*5.7));
 c*=1.-.19*dot(edge,edge);
 let grain=(noise(vec2f(id.xy))-.5)*(.024+.037*smoothstep(.09,.39,c.g));
 return Out(vec4f(c+grain,1.));
}
`
