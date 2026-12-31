import { wgsl } from '@everlight/rendering'
import { decode } from './packing'
import type { Pose } from './route'

export const size = 2048
export const extent = 1280
const step = extent / size
const slope = [2.25, -0.55] as const
export function shadowOrigin(p: Pose, ground: number) {
  // Keep texels fixed in world space, even as the camera crosses the ridge.
  const lead = Math.min(320, 100 + Math.max(0, p.y - ground) * 0.68)
  const x = p.x + Math.sin(p.yaw) * lead + slope[0] * ground
  const s = p.s + Math.cos(p.yaw) * lead + slope[1] * ground
  return [Math.round(x / step) * step, Math.round(s / step) * step, 0, 0]
}
export function lightBounds(x: number, y: number, s: number) {
  return [x + slope[0] * y, s + slope[1] * y]
}
const projection = wgsl`
fn solar(p:vec3f)->vec3f{
 let q=p.xz+p.y*vec2f(${slope.join(',')})-u.origin.xy;
 return vec3f(q/${extent / 2}.,.1+p.y/1024.);
}
`
export const illumination =
  projection +
  wgsl`
fn visibility(p:vec3f,fallback:f32)->f32{
 let q=solar(p);
 let rim=max(abs(q.x),abs(q.y));
 if(rim>=.996){return fallback;}
 let coord=(q.xy*vec2f(.5,-.5)+.5)*${size}.-.5;
 let pixel=vec2i(floor(coord));
 let uv=fract(coord);
 let bias=q.z+.00082;
 let a=step(textureLoad(sunMap,pixel,0),bias);
 let b=step(textureLoad(sunMap,pixel+vec2i(1,0),0),bias);
 let c=step(textureLoad(sunMap,pixel+vec2i(0,1),0),bias);
 let d=step(textureLoad(sunMap,pixel+vec2i(1,1),0),bias);
 let direct=mix(mix(a,b,uv.x),mix(c,d,uv.x),uv.y);
 return mix(direct,fallback,smoothstep(.62,.995,rim));
}
`
export const caster =
  projection +
  decode +
  wgsl`
struct Shade{
 @builtin(position) position:vec4f,
 @location(0) uv:vec2f,
}
@vertex fn vertex(@builtin(vertex_index) id:u32,@location(0) bits:vec2u)->Shade{
 // A cleared map remains a valid input at zero density.
 if(u.look.z==0.){return Shade(vec4f(0.,0.,-1.,1.),vec2f(0.));}
 let root=anchor(bits);
 let uv=vec2f(f32(id%2u),f32(id/2u));
 let variety=varietyOf(bits);
 let ratio=mix(.69,.87,step(15.5,variety));
 let width=root.w*ratio;
 let p=root.xyz+vec3f(.23804,.0,.97126)*(uv.x-.5)*width+vec3f(0.,root.w*(1.-uv.y),0.);
 return Shade(vec4f(solar(p),1.),(vec2f(variety%8.,floor(variety*.125))+uv)/vec2f(8.,4.));
}
@fragment fn fragment(in:Shade){if(textureSample(foliage,tiled,in.uv).a<.254){discard;}}
`
