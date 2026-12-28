import { budShape } from './buds'
import { meadow, sequence } from './planting'
import { sun } from './sun'
import { extent, wrap, type Land } from './land'
import type { Pose } from './camera'
import { wgsl } from '@everlight/rendering'
import { shoots, recordCount, structureSize, fullyBranched, lastBough } from './boughs'

export { shoots, recordCount, structureSize }
export const branchCount = 64 * 12 * 6 + 320 * 5 * 6
export const foliageCount = shoots * 6
const tile = 32
const sides = extent / tile
const group = (x: number, z: number) => ((x + sides) & (sides - 1)) + ((z + sides) & (sides - 1)) * sides
// Bound every woody segment and leaf plane by height. This rejects tall
// trees whose bases alone cross the projection. Each band includes the
// maximum wind and stretch selectable by the inspector.
export function shadowProfiles(skeleton: Float32Array) {
  if (skeleton.length !== structureSize * 8) throw Error('Missing woodland branches')
  return Array.from({ length: 8 }, (_, species) => {
    const segments = Array.from({ length: 8 }, () => ({ low: Infinity, high: -Infinity, radius: 0 }))
    for (let i = 0; i < recordCount; i++) {
      const at = 8 * (species * recordCount + i)
      const leaf = i >= 384
      const w = leaf
        ? 0.081
        : Math.max(skeleton[at + 3], skeleton[at + 7]) * (i < 64 ? 1.55 : 1.07) + 0.005
      const top = skeleton[at + 5],
        base = leaf ? top : skeleton[at + 1]
      const a = leaf ? 0 : Math.hypot(skeleton[at], skeleton[at + 2])
      const b = Math.hypot(skeleton[at + 4], skeleton[at + 6])
      const band = segments[Math.max(0, Math.min(7, Math.floor((top + base) * 4)))]
      const high = Math.max(base, top) + w
      band.low = Math.min(band.low, Math.min(base, top) - w - 0.02)
      band.high = Math.max(band.high, high - 0.02)
      band.radius = Math.max(
        band.radius,
        1.22 * (Math.max(a, b) + w + (leaf ? 0.007 : 0)) + 0.042 * high * high,
      )
    }
    return segments.filter((t) => t.radius > 0)
  })
}
type Profile = ReturnType<typeof shadowProfiles>[number]
const conservative = [{ low: -0.13, high: 1.12, radius: 0.84 }]
export function shadesEye(x: number, y: number, z: number, h: number, bands: Profile) {
  const width = Math.abs(x * sun.horizontal[0] + z * sun.horizontal[2]) - sun.width - 0.04
  const elevation = x * sun.vertical[0] + y * sun.vertical[1] + z * sun.vertical[2]
  const depth = -x + 0.39 * y + 0.225 * z
  for (const band of bands) {
    const r = band.radius * h
    if (width > r) continue
    const mid = (band.low + band.high) * 0.5 * h
    const half = (band.high - band.low) * 0.5 * h
    if (
      Math.abs(elevation + sun.vertical[1] * mid) >
      sun.height + 0.04 + 0.356 * r + sun.vertical[1] * half
    )
      continue
    if (Math.abs(depth + 0.39 * mid) <= 55.6 + 1.026 * r + 0.39 * half) return true
  }
  return false
}

// Bins in metres are independent of resolution. A crown is at most 46 m from
// its transition. Never drop nearer trees to enforce a fixed number per shot.
export function treeIndex(land: Land, skeleton?: Float32Array) {
  const profiles = skeleton && shadowProfiles(skeleton)
  const bins = Array.from({ length: sides * sides }, () => [] as number[])
  const trees = land.trees
  for (let i = 0; i < trees.length; i += 4)
    bins[group(Math.floor(trees[i] / tile), Math.floor(trees[i + 1] / tile))].push(i)
  return (p: Pose) => {
    const frontOrder: { distance: number; offset: number }[] = [],
      shade: number[] = []
    const ca = Math.cos(p.yaw),
      sa = Math.sin(p.yaw),
      cp = Math.cos(p.pitch),
      sp = Math.sin(p.pitch)
    const ty = Math.tan(meadow.fov / 2),
      tx = (ty * 16) / 9,
      fx = Math.hypot(1, tx),
      fy = Math.hypot(1, ty)
    const px = Math.floor(p.x / tile),
      pz = Math.floor(p.z / tile)
    const elevation = land.height(p.x, p.z) + p.height
    for (let j = pz - 3; j <= pz + 3; j++)
      for (let i = px - 3; i <= px + 3; i++) {
        for (const k of bins[group(i, j)]) {
          const x = trees[k],
            z = trees[k + 1],
            h = trees[k + 2]
          const dx = wrap(x - p.x),
            dz = wrap(z - p.z),
            dy = land.height(x, z) - elevation
          const center = dy + h * 0.5
          // A trunk behind the eye can still shade visible grasses. Select
          // against the light before testing the camera's four side planes.
          const bounds = 0.84 * h + 0.6
          if (shadesEye(dx, dy, dz, h, profiles?.[Math.floor(trees[k + 3])] ?? conservative))
            shade.push(x, z, h, trees[k + 3])
          const radius = Math.min(46, 12 + h * 2.24)
          if (dx * dx + dz * dz + dy * dy > radius * radius) continue
          const along = sa * dx + ca * dz
          const front = cp * along + sp * center
          if (
            Math.abs(ca * dx - sa * dz) > front * tx + bounds * fx ||
            Math.abs(cp * center - sp * along) > front * ty + bounds * fy
          )
            continue
          frontOrder.push({ distance: dx * dx + dz * dz + center * center, offset: k })
        }
      }
    // Near branches go first for early depth rejection, independent of
    // camera yaw. Leave the sun's order alone when only the eye turns.
    frontOrder.sort((a, b) => a.distance - b.distance)
    const color = new Float32Array(4 * frontOrder.length)
    for (let i = 0; i < frontOrder.length; i++) {
      const k = frontOrder[i].offset
      for (let j = 0; j < 4; j++) color[4 * i + j] = trees[k + j]
    }
    return { color, cast: new Float32Array(shade) }
  }
}

// The sprigs occupy 3D branches. Each fork carries a different lighting
// gradient and a mix of backlit and occluded leaves.
export function sprigs(seed: number) {
  const rng = sequence(seed)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2048
  const ctx = canvas.getContext('2d')!
  const vary = (n: number) => n * (rng() * 2 - 1)
  function stroke(x: number, y: number, u: number, v: number, r: number, color: string) {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.strokeStyle = color
    ctx.lineWidth = r
    ctx.stroke()
  }
  for (let k = 0; k < 16; k++) {
    const pine = k >= 8
    ctx.save()
    ctx.translate((k % 4) * 512, Math.floor(k / 4) * 512)
    ctx.beginPath()
    ctx.rect(2, 2, 508, 508)
    ctx.clip()
    for (let j = 0; j < 17; j++) {
      const theta = j * 2.39996 + vary(0.44)
      const r = 85 + rng() * 111
      const dx = r * Math.cos(theta),
        dy = r * Math.sin(theta)
      stroke(256, 281, 256 + dx, 256 + dy - 25, 1 + rng() * 4, '#443821')
      for (let t = 0; t < (pine ? 18 : 9); t++) {
        const d = 0.22 + 0.78 * rng()
        const bx = 256 + dx * d,
          by = 281 + (dy - 25) * d
        const a = theta + (t % 2 ? 1 : -1) * (0.42 + rng())
        const x = bx + (36 + rng() * 14) * Math.cos(a),
          y = by + (36 + rng() * 14) * Math.sin(a)
        stroke(bx, by, x, y, 1.8, '#493622')
        for (let b = 0; b < (pine ? 26 : 8); b++) {
          const u = rng(),
            xx = bx + (x - bx) * u,
            yy = by + (y - by) * u
          const angle = a + vary(1.81)
          const lum = (0.44 + rng() * 0.74) * (0.55 + d * 0.68) * (0.69 + (0.49 * j) / 17)
          const paint = (f: number) =>
            'rgb(' +
            [pine ? 124 : 151, pine ? 119 : 138, 64].map((c) => Math.floor(c * lum * f)).join(',') +
            ')'
          const len = pine ? 16 + rng() * 24 : 12 + rng() * 26
          if (pine) {
            stroke(xx, yy, xx + len * Math.cos(angle), yy + len * Math.sin(angle), 1.6 + rng(), paint(1))
          } else {
            ctx.save()
            ctx.translate(xx, yy)
            ctx.rotate(angle)
            const w = len * (0.22 + 0.31 * rng())
            for (const dir of [-1, 1]) {
              ctx.beginPath()
              ctx.moveTo(0, 0)
              ctx.bezierCurveTo(len * 0.32, w * dir, len * 0.68, w * dir, len, 0)
              ctx.quadraticCurveTo(len * 0.39, w * 0.14, 0, 0)
              const shade = ctx.createLinearGradient(0, 0, len, w * dir * 0.4)
              const gain = dir < 0 ? 0.71 : 1.04
              shade.addColorStop(0, paint(0.62 * gain))
              shade.addColorStop(0.67, paint(1.12 * gain))
              shade.addColorStop(1, paint(1.43 * gain))
              ctx.fillStyle = shade
              ctx.fill()
            }
            for (let row = 1; row < 5; row++) {
              const from = len * row * 0.147
              for (const dir of [-1, 1])
                stroke(from, 0, from + 0.19 * len, dir * w * (0.58 - row * 0.033), 0.46, paint(1.12))
            }
            stroke(0, 0, len * 0.91, 0, 0.75, paint(1.22))
            ctx.restore()
          }
        }
      }
    }
    ctx.restore()
  }
  return canvas
}

const treeFrame = (joints = false) => wgsl`
struct WoodOut {
  @builtin(position) position:vec4f,
  @location(0) uv:vec2f,
  @location(1) normal:vec3f,
  @location(2) rel:vec3f,
  @location(3) light:vec3f,
  @location(4) blend:f32,
  @location(5) section:f32,
}
@vertex
fn vertex(@builtin(vertex_index) index:u32,@location(0) specimen:vec4f${joints ? ',@location(1) knot:vec4f' : ''})->WoodOut {
  // Remove the integer repeat before the subtraction. Folding relative
  // coordinates through fract() loses fractional motion near the camera.
  let p=specimen.xy+round((u.eye.xz-specimen.xy)/2048.)*2048.;
  let local=p-u.eye.xz;
  let data=field(p);
  let root=vec3f(local.x,data.x-u.eye.y,local.y);
  let species=u32(specimen.w);
  let s=fract(specimen.w);
  let h=specimen.z;
  let limit=min(46.,12.+2.24*h);
  let blend=1.-smoothstep(limit*.64,limit,length(root));
  let spin=6.283*s;
  let sc=vec2f(cos(spin),sin(spin));
  let hscale=h*(.84+.38*fract(s*31.));
  let woodTint=mix(vec3f(.78,.9,.78),vec3f(1.1,1.,.88),s);
  let lightLevel=.71+.29*data.y;
`
const structure = treeFrame()
const finish = (coverage = 'blend', section = '0.') => wgsl`
  let rotated=vec2f(pos.x*sc.x-pos.z*sc.y,pos.z*sc.x+pos.x*sc.y);
  let sway=branchWind(p)*pos.y*pos.y*h;
  let rel=root+vec3f(rotated.x*hscale+sway.x,pos.y*h-.02*h,rotated.y*hscale+sway.y);
  let normal=vec3f(axis.x*sc.x-axis.z*sc.y,axis.y,axis.z*sc.x+axis.x*sc.y);
  return WoodOut(project(rel),uv,normal,rel,rgb,${coverage},${section});
}
`
function timberShader(joints: boolean) {
  return (
    treeFrame(joints) +
    wgsl`
${
  joints
    ? wgsl`
  let trunk=false;
  let sides=6u;
  let ix=index;
  let segment=skeleton[u32(knot.x)+(ix/14u)*2u];
  let pair=skeleton[u32(knot.x)+(ix/14u)*2u+1u];
`
    : wgsl`
  let trunk=index<1664u;
  let sides=select(5u,12u,trunk);
  let ix=select(index-1664u,index,trunk);
  let ring=select(ix/12u+64u,ix/26u,trunk);
  let segment=skeleton[species*${recordCount}u+ring];
`
}
  let t=vec2f(f32(ix%(sides+1u)),f32((ix/(sides+1u))%2u));
  ${
    joints
      ? wgsl`
  let frame=select(pair.low,pair.high,t.y>.5);
  let along=frame.xyz;
  let pole=select(vec3f(0.,0.,1.),vec3f(1.,0.,0.),frame.w<0.);
  let tangent=normalize(cross(along,pole));
  let bitangent=cross(tangent,along);
  `
      : wgsl`
  let line=segment.high.xyz-segment.low.xyz;
  let along=normalize(line+vec3f(0,.00001,0));
  let tangent=select(normalize(cross(along,vec3f(0,0,1))),vec3f(1,0,0),trunk);
  let bitangent=select(cross(tangent,along),vec3f(0,0,1),trunk);
  `
  }
  let angle=t.x/f32(sides);
  let axis=tangent*cos(angle*6.2831853)+bitangent*sin(angle*6.2831853);
  let r=mix(segment.low.w,segment.high.w,t.y)*(1.+.061*sin(31.416*angle+spin));
  let stem=mix(segment.low.xyz,segment.high.xyz,t.y);
  let corrugation=.058*sin(18.85*angle+stem.y*9.+spin*.53)+.045*sin(50.265*angle+stem.y*49.+spin);
  let flare=(1.-smoothstep(.0,.112,stem.y))*(.12+.22*pow(.5+.5*cos(31.416*angle+spin),3.));
  let girth=r*select(1.,1.+corrugation+flare,trunk);
  let join=${joints ? '0.' : '.008'};
  let pos=stem+axis*girth+select((t.y-.5)*join*along,vec3f(0),trunk);
  // A branch growing sideways still needs a longitudinal texture coordinate.
  // The radial term follows the bough away from the stem at its fork.
  let alongBark=${joints ? 'abs(frame.w)' : 'select(.58*stem.y+length(stem.xz),stem.y+stem.z*.12,trunk)'};
  let uv=vec2f(angle*select(.31,1.,trunk)+s,-alongBark*h*1.26+s);
  let rgb=woodTint*(.81+.42*s)*lightLevel*mix(.55,1.,smoothstep(.0,.13,pos.y));
` +
    finish('blend', joints ? '1.' : 'select(-1.,0.,trunk)') +
    wgsl`
fn retired(in:WoodOut)->bool{
  if(in.section==0.){return false;}
  let weight=smoothstep(${fullyBranched},${lastBough},length(in.rel));
  let keepOld=weight>threshold(in.position.xy);
  return keepOld==(in.section>.0);
}
@fragment
fn fragment(in:WoodOut)->Out {
  let base=textureSample(bark,tiled,in.uv).rgb;
  let detail=textureSample(barkNormal,tiled,in.uv).rgb*2.-1.;
  if(in.blend<threshold(in.position.xy)||retired(in)){discard;}
  let n=normalize(in.normal);
  let bump=normalize(n+vec3f(n.z*detail.x,detail.y,-n.x*detail.x)*.84);
  let sunlight=normalize(vec3f(-1,.39,.225));
  let facing=max(0.,dot(bump,sunlight));
  let gaps=lightGap(in.rel,.036);
  let knots=vec2f(in.uv.x*6.+in.uv.y*.09,in.uv.y*4.);
  let moss=smoothstep(.64,.84,noise(knots*.46)*.62+noise(knots*4.)*.25+.4*detail.x);
  let crack=smoothstep(.28,.91,noise(knots*vec2f(17.,4.))+.18*detail.x);
  let barkTone=mix(base*(.72+.4*crack),vec3f(.43,.452,.26)*(.82+.52*detail.y),moss*.77);
  let color=barkTone*(.49+.17*detail.z+1.37*facing*gaps)*in.light+vec3f(.012,.018,.025);
  return Out(vec4f(aerial(color,in.rel),surfaceId()));
}
`
  )
}
export const timber = timberShader(false)
export const jointed = timberShader(true)
function sprays(shadow: boolean) {
  return (
    budShape +
    structure +
    wgsl`
  let k=index/4u;
  let t=vec2f(f32(index%2u),f32((index/2u)%2u));
  let part=skeleton[species*${recordCount}u+k+384u];
  let g=fract(f32(k)*.618034+s);
  let a=g*6.2831853;
  let az=vec3f(cos(a),0.,sin(a));
  let tilt=fract(g*134.74)*2.32-1.16;
  let across=vec3f(-az.z*sin(tilt),cos(tilt),az.x*sin(tilt));
  let span=select(.077,.071,species>=4u)*(.61+.79*fract(g*75.));
  let anchor=part.high.xyz;
  let flutter=sin(u.eye.w*(1.72+g)+g*41.)*u.facing.z*.0025;
  let pos=anchor+span*((t.x-.5)*az+(t.y-.5)*across)+vec3f(flutter,flutter*.47,.0);
  let axis=cross(az,across);
  let cellId=floor(8.*fract(g*61.))+select(0.,8.,species>=4u);
  let uv=(vec2f(cellId%4.,floor(cellId*.25))+vec2f(t.x,1.-t.y)*.99+.005)*.25;
  let offset=u32(floor(s*8.+.5))%8u;
  let open=f32((u32(part.high.w)>>(offset*3u))&7u)/7.;
  let side=clamp(.91-(anchor.x*sc.x-anchor.z*sc.y)*.9,.64,1.24);
  let tint=mix(vec3f(.97,.97,.95),vec3f(1.19,1.,.87),s);
  let direct=vec3f(.45,.49,.56)+vec3f(.82,.694,.47)*open*open;
  let rgb=direct*tint*part.low.w*lightLevel*side*(.69+.39*anchor.y)*(.66+.62*fract(g*49.));
` +
    finish((shadow ? '' : 'blend*') + '(1.-budWeight(root,anchor,sc,h,hscale))') +
    wgsl`
@fragment
fn fragment(in:WoodOut)->Out {
  let step=fwidth(in.uv)*2048.;
  let mip=clamp(log2(max(max(step.x,step.y),1.))-.54,0.,4.);
  let tex=textureSampleLevel(twigs,tiled,in.uv,mip);
  let coverage=mix(.43,.36,smoothstep(.35,3.,mip));
  if(tex.a<coverage||in.blend<=threshold(in.position.xy)){discard;}
  let opening=lightGap(in.rel,.032);
  let trans=.74+.36*opening+.19*abs(dot(in.normal,vec3f(-.83,.38,.24)));
  let reflected=tex.rgb*(in.light*trans/tex.a);
  let blue=vec3f(.018,.031,.052)*(1.-opening);
  let color=reflected/(1.+.29*max(0.,reflected.g-.45))+blue;
  return Out(vec4f(aerial(color,in.rel),surfaceId()));
}
`
  )
}
// The viewer's distance fade is not a boundary of the light projection.
export const leaves = sprays(false)
export const leafCasters = sprays(true)
