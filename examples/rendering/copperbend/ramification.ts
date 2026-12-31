import { sections } from './sections'
import { scatter } from './sward'
import { wgsl } from '@everlight/rendering'

/** Each section of the bole has a seam vertex for continuous bark UVs.
 * A first-order limb carries a bent and folded fan. Within twigReach,
 * a tapered wood tube and alternating second-order shoots share its spine. */
export const twigReach = 47
export const budReach = 17
export const habit = {
  whorls: 12,
  limbs: 7,
  sides: 18,
  rings: [0, 0.013, 0.034, 0.061, 0.104, 0.159, 0.24, 0.301, 0.386, 0.493, 0.58, 0.681, 0.838, 0.977],
  forks: 8,
  tubeSides: 6,
  buds: 5,
} as const
const { whorls, limbs, rings, sides, forks, tubeSides } = habit
export const branches = whorls * limbs
export const crownNodes = 49
export const sprayStart = crownNodes + rings.length * (sides + 1)
export const tubeStride = tubeSides + 1
export const limbSegments = 4
export const fanNodes = (limbSegments + 1) * 3
export const tubeNodes = tubeStride * (limbSegments + 1)
export const forkNodes = 9
export const shootNodes = tubeNodes + forkNodes * forks
export const tipsPerBranch = forks * habit.buds

function quad(out: number[], a: number, b: number, c: number, d: number) {
  out.push(a, b, c, b, d, c)
}
export function boughIndices(crown: Uint32Array) {
  const out = Array.from(crown)
  for (let r = 1; r < rings.length; r++)
    for (let k = 0; k < sides; k++) {
      const a = crownNodes + (r - 1) * (sides + 1) + k
      quad(out, a, a + 1, a + sides + 1, a + sides + 2)
    }
  for (let j = 0; j < branches; j++)
    for (let v = 0; v < limbSegments; v++)
      for (let k = 0; k < 2; k++) {
        const a = sprayStart + fanNodes * j + 3 * v + k
        quad(out, a, a + 1, a + 3, a + 4)
      }
  return new Uint32Array(out)
}
export function twigIndices() {
  const out: number[] = []
  for (let j = 0; j < branches / sections('twigs'); j++) {
    const first = j * shootNodes
    for (let r = 0; r < limbSegments; r++)
      for (let k = 0; k < tubeSides; k++) {
        const a = first + r * tubeStride + k
        quad(out, a, a + 1, a + tubeStride, a + tubeStride + 1)
      }
    for (let i = 0; i < forks; i++) {
      const firstVertex = first + tubeNodes + i * forkNodes
      for (const j of [0, 1, 3, 4]) {
        const a = firstVertex + j
        quad(out, a, a + 1, a + 3, a + 4)
      }
    }
  }
  return new Uint32Array(out)
}

export function budIndices() {
  const out: number[] = []
  for (let j = 0; j < (branches * tipsPerBranch) / sections('buds'); j++) {
    const a = j * 6
    quad(out, a, a + 1, a + 3, a + 4)
    quad(out, a + 1, a + 2, a + 4, a + 5)
  }
  return new Uint32Array(out)
}

/** Branches are tied to the same flexing stem and the same linear
 * segments in both passes. Interpolate attachment along the segment, not
 * along the ideal curve, so no gap opens up as the wind turns the tree. */
export const structure =
  scatter +
  wgsl`
fn xys(x:vec2f,y:f32)->vec3f{return vec3f(x.x,y,x.y);}
fn stem(ht:f32,bias:vec2f,wind:f32,v:f32)->vec3f{
 let sway=(bias*ht+vec2f(wind,.21*wind))*v*v;
 let crook=vec2f(bias.y,-bias.x)*(ht*v*(1.-v)*1.62);
 return xys(sway+crook,v*ht);
}
fn spine(radial:vec2f,span:f32,rise:f32,bow:f32,skew:f32,t:f32)->vec3f{
 let f=fract(t*${limbSegments}.);
 let k=4.*t*(1.-t)-${4 / (limbSegments * limbSegments)}*f*(1.-f);
 let xz=radial*t+vec2f(radial.y,-radial.x)*skew*k;
 return span*xys(xz,rise*t-bow*k);
}
// The fine leaf anchors follow exactly the two segments of the folded shoot.
fn shoot(axis:vec3f, arch:vec3f, t:f32)->vec3f{
 return axis*t + arch*(1.-abs(2.*t-1.));
}
fn pointsOnBole(i:u32)->f32{
 ${rings
   .slice(0, -1)
   .map((v, i) => 'if(i==' + i + 'u){return ' + v.toFixed(4) + ';}')
   .join('\n ')}
 return ${rings[rings.length - 1]};
}
`
