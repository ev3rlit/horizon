import { instancePage } from '@everlight/rendering/representation'
import type { Pose } from './route'
import { wgsl } from '@everlight/rendering'
import { type Basin, random, field, river, width } from './basin'
import { light } from './light'
import { illumination } from './sun'

/** Gravel and willow bars follow the river, including the bends where a
 * regular x/z grid would leave the visible outside bank almost empty. */
export function alluvium(land: Basin) {
  const roll = random(land.key * 13),
    moisture = field(land.key * 23)
  const entries: number[] = []
  for (let s = -1230; s < 4310; s += 0.9) {
    const mid = river(s),
      radius = width(s)
    for (const sign of [-1, 1]) {
      let a = mid + sign * (radius - 23),
        b = mid + sign * (radius + 21)
      if (land.height(a, s) > 0 || land.height(b, s) <= 0) continue
      for (let j = 0; j < 8; j++) {
        const m = (a + b) * 0.5
        if (land.height(m, s) > 0) b = m
        else a = m
      }
      const bar = moisture(a * 0.021, s * 0.021)
      const density = 0.55 + 0.62 * bar + 0.34 * moisture(s * 0.14, a * 0.14)
      const count = Math.max(0, Math.floor(roll() + density * 3.7))
      for (let j = 0; j < count; j++) {
        const x = a + sign * (roll() * 5.6 - 1.68)
        const z = s + roll() - 0.5
        const y = land.height(x, z)
        const size = 0.13 + roll() ** 3 * (0.8 + 0.49 * bar)
        if (y > -0.61 * size && y < 2.8) entries.push(x, y, z, size)
      }
      const seedlings = Math.floor(roll() + Math.max(0, 1.44 - 1.78 * bar))
      for (let j = 0; j < seedlings; j++) {
        const x = b + sign * (3.2 + roll() ** 1.3 * 16.1)
        const z = s + roll() * 1.6
        const y = land.height(x, z)
        const size = 0.58 + roll() ** 1.54 * 3.69
        if (y > 0.43 && y < 5.7) entries.push(x, y - 0.28, z, -size)
      }
    }
  }
  return new Float32Array(entries)
}

const shoreReach = 920
/** The river was surveyed in downstream order. Keep contiguous stretches
 * together. Their horizontal bounds conservatively include every stone
 * whose distance taper can still be nonzero, even when looking straight down. */
export function riverBars(land: Basin) {
  const records = alluvium(land)
  const bands: {
    lo: number
    hi: number
    start: number
    end: number
    page: ReturnType<typeof instancePage>
  }[] = []
  for (let first = 0; first < records.length; first += 4 * 256) {
    const batch = records.subarray(first, first + 4 * 256)
    let lo = Infinity,
      hi = -Infinity,
      start = Infinity,
      end = -Infinity
    for (let i = 0; i < batch.length; i += 4) {
      lo = Math.min(lo, batch[i])
      hi = Math.max(hi, batch[i])
      start = Math.min(start, batch[i + 2])
      end = Math.max(end, batch[i + 2])
    }
    bands.push({ lo, hi, start, end, page: instancePage(batch, 4) })
  }
  function at(eye: Pose) {
    return bands
      .filter((b) => {
        const dx = Math.max(b.lo - eye.x, eye.x - b.hi, 0)
        const ds = Math.max(b.start - eye.s, eye.s - b.end, 0)
        return dx * dx + ds * ds < shoreReach * shoreReach
      })
      .map((b) => b.page)
  }
  return { at, capacity: Math.max(1, records.length / 4) }
}

export function stoneIndices() {
  const mesh = [0, 1, 2, 1, 3, 2]
  for (let i = 0; i < 6; i++) {
    const a = 4 + 2 * i,
      b = 4 + 2 * ((i + 1) % 6)
    mesh.push(a, a + 1, b, b, b + 1, a + 1, a + 1, b + 1, 16)
  }
  return new Uint32Array(mesh)
}
export const bank =
  light +
  illumination +
  wgsl`
struct Pebble{
 @builtin(position) position:vec4f,
 @location(0) p:vec3f,
 @location(1) tint:vec3f,
 @location(2) uv:vec2f,
 @location(3) bush:f32,
}
@vertex fn vertex(@builtin(vertex_index) id:u32,@location(0) root:vec4f)->Pebble{
 let bush=root.w<0.;
 let base=root.xyz-u.eye.xyz;
 let d=length(base);
 let extent=abs(root.w)*(1.-smoothstep(520.,${shoreReach}.,d));
 if((bush!=(id<4u))||extent<.04){return Pebble(vec4f(0.,0.,-1.,1.),vec3f(0.),vec3f(0.),vec2f(0.),0.);}
 let r=fract(root.x*.177-root.z*.5547);
 if(bush){
   let uv=vec2f(f32(id%2u),f32(id/2u));
   let top=1.-uv.y;
   let gust=.037*sin(u.eye.w*1.5+root.z*.576)*top;
   let xz=u.look.xy*((uv.x-.5)*1.64+gust)*extent;
   let p=base+vec3f(xz.x,top*extent,xz.y);
   let variant=16.+floor(15.99*r);
   let st=(vec2f(variant%8.,floor(variant/8.))+uv)/vec2f(8.,4.);
   let tint=mix(vec3f(.327,.493,.31),vec3f(.956,.642,.39),r);
   return Pebble(project(p),p,tint,st,1.);
 }
 let k=f32((id-4u)/2u);
 let angle=r*6.28+k*1.04719755;
 let upper=f32(id%2u);
 let width=extent*(1.-.32*upper)*(.731+.36*fract(r+2.733*k));
 let dome=vec3f(cos(angle)*width,(upper-.42)*extent*(.748+r*.482),sin(angle)*width*.77);
 let offset=select(dome,extent*vec3f(r*.481-.19,.68+.26*r,-.17),id==16u);
 let tint=mix(vec3f(.286,.232,.191),vec3f(.626,.58,.528),r);
 let p=base+offset;
 return Pebble(project(p),p,tint,vec2f(.1),0.);
}
@fragment fn fragment(in:Pebble)->Out{
 let c=textureSample(foliage,tiled,in.uv);
 let world=in.p+u.eye.xyz;
 let mask=visibility(world,1.);
 let normal=normalize(cross(dpdx(in.p),dpdy(in.p)));
 let facing=select(-normal,normal,dot(normal,in.p)<0.);
 let grain=textureSample(weather,tiled,world.xz*.36);
 var colour=in.tint*(.381+mask*max(0.,dot(facing,sunlight())))*(grain.r*.7+.71)*(.58+.42*smoothstep(0.,.44,world.y));
 if(in.bush>.5){
  if(c.a<.31){discard;}
  colour=c.rgb*in.tint*(.414+.59*mask);
 }
 return Out(vec4f(air(colour,in.p),1.));
}
`
