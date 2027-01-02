import { wgsl } from '@everlight/rendering'

export const dream = { breath: true, haze: true, reflection: true }
export type Effects = typeof dream
export function strengths(e: Effects) {
  return [Number(e.breath), Number(e.haze), Number(e.reflection), 0]
}

// All three processes sample absolute scene time, including after a pause or cut.
export const atmosphere = wgsl`
fn suite(zone:f32,t:f32)->f32{
 let phase=fract((zone-.5647)*2.44+t*.012);
 return smoothstep(.008,.024,phase)*(1.-smoothstep(.12,.135,phase))*step(.56,zone);
}
fn circuit(p:vec2f,t:f32)->f32{
 let phase=p.x*.021+p.y*.013+sin(p.y*.034-p.x*.007);
 return 1.+u.effects.x*(.043*sin(.48*t+phase)+.026*sin(.27*t-p.x*.011+p.y*.022));
}
fn seed_at(p:vec2f)->f32{
 var v=fract(p.xyx*vec3f(.1031,.103,.0973));
 v+=vec3f(dot(v,v.yzx+33.33));
 return fract((v.x+v.y)*v.z);
}
fn vapour(p:vec2f)->f32{
 let a=floor(p);
 let f=fract(p);
 let k=f*f*(3.-2.*f);
 return mix(mix(seed_at(a),seed_at(a+vec2f(1.,0.)),k.x),
            mix(seed_at(a+vec2f(0.,1.)),seed_at(a+vec2f(1.)),k.x),k.y);
}
fn valley(c:vec3f,p:vec2f,depth:f32,t:f32)->vec3f{
 let wind=vec2f(p.x-3.9*t,p.y+8.*sin(p.x*.005-.032*t));
 let wide=vapour(wind/vec2f(285.,52.)+vec2f(31.,23.));
 let cloud=vapour((wind+vec2f(t*1.15,wide*24.))/vec2f(127.,19.));
 let detail=vapour(wind/vec2f(56.,7.)+cloud);
 let mist=smoothstep(.19,.86,.50*wide+.36*cloud+.14*detail);
 let sky=smoothstep(.94,.99,depth);
 let height=(p.y-288.+34.*sin(p.x*.008))/146.;
 let fog=exp(-height*height);
 let band=smoothstep(0.,150.,p.y);
 let layer=depth*(.34+.66*depth)*(.14+.86*mist);
 let alpha=u.effects.y*layer*(.13+.36*fog+sky*(.08+.18*band));
 let violet=.5+.5*sin(p.x*.005+1.4*wide);
 let air=mix(vec3f(.105,.32,.57),vec3f(.36,.225,.485),violet);
 // A denser low layer settles in the valley below the hills.
 let belt=(p.y-324.+17.*sin(p.x*.014+wide*3.))/69.;
 let scatter=exp(-belt*belt)*depth*mist*vec3f(.052,.10,.157);
 return mix(c,air,alpha)+scatter*u.effects.y;
}
// A nearby facade is a proxy for the off-camera light field. Reflect the
// projected source coordinate per pane and integrate across the vertical blur.
fn return_light(surface:vec3f,p:vec2f,t:f32)->vec3f{
 let size=vec2f(1712.,962.);
 let uv=vec2f(surface.b/max(surface.g,.02),(p.y+92.+53.*surface.r)/size.y);
 if(uv.y>1.){return vec3f(0.);}
 let v=vec2f(0.,.007);
 let shine0=glow(uv)*.5+.25*(glow(uv-v)+glow(uv+v));
 let q=uv*size-vec2f(39.,0.);
 let mask=textureSampleLevel(flags,glass,uv,0.).rgb;
 let zone=textureLoad(flags,vec2i(clamp(uv*2.*size,vec2f(0.),size*2.-1.)),0).r;
 let bounce=shine0*vec3f(.64,.94,1.23);
 var light=bounce*circuit(q,t)*(1.-.68*suite(zone,t));
 light+=vec3f(.1,.38,1.2)*min(mask.g,mask.b)*u.clock.y;
 let road=(q-vec2f(1216.,456.))/vec2f(208.,272.);
 if(all(road>vec2f(0.))&&all(road<vec2f(1.))){
   light+=textureSampleLevel(flow,glass,road,0.).rgb*.78*max(0.,mask.g-mask.b);
 }
 return light*surface.g*u.effects.z;
}
`
