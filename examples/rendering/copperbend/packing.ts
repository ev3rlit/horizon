import { wgsl } from '@everlight/rendering'
import { grid, type Patch } from './basin'

/** Two u32 per canopy. 17 bits of signed x/s at 1/16 m, 14 of positive
 * elevation at 1/16 m, 7 of height at 1/4 m, 5 of variety, 4 of direct light.
 * The two paths share this exact quantization, including the reference. */
export function pack(patch: Patch) {
  const { trees } = patch
  const words = new Uint32Array(trees.length / 2)
  for (let i = 0; i < trees.length; i += 4) {
    const x = Math.round(trees[i] * 16) + 65536
    const y = Math.round(trees[i + 1] * 16)
    const s = Math.round((trees[i + 2] - grid.center) * 16) + 65536
    const v = trees[i + 3]
    const light = Math.round((Math.floor(v / 1024) * 15) / 31)
    const id = Math.floor(v / 32) % 32
    const ht = Math.round((v % 32) * 4)
    if (x < 0 || x >= 131072 || s < 0 || s >= 131072 || y < 0 || y >= 16384 || ht < 1 || ht >= 128)
      throw Error('Tree outside Copperbend encoding')
    words[i / 2] = x | (y << 17) | ((id >> 4) << 31)
    words[i / 2 + 1] = s | (ht << 17) | ((id & 15) << 24) | (light << 28)
  }
  return words
}
/** Exact 32-bit thinning rank used by the canopy, shade and root collar.
 * Both sources use the same quantized coordinates, independent of view. */
export function rank(x: number, s: number) {
  let k = Math.imul(x & 131071, 3043429) ^ Math.imul(s & 131071, 568129)
  k = Math.imul(k ^ (k >>> 15), 0x45d9f3b)
  return k >>> 0
}
export const thinning = (x: number, s: number, density: number) =>
  density >= 1 || rank(x, s) / 4294967296 < density

export const decode = wgsl`
fn anchor(bits:vec2u)->vec4f {
 let pos=(vec2f(bits&vec2u(131071u))-65536.)*.0625;
 let y=f32((bits.x>>17u)&16383u)*.0625;
 let h=f32((bits.y>>17u)&127u)*.25;
 return vec4f(pos.x,y,pos.y+${grid.center}.,h);
}
fn varietyOf(bits:vec2u)->f32{return f32((bits.y>>24u)&15u)+16.*f32(bits.x>>31u);}
fn lightOf(bits:vec2u)->f32{return f32(bits.y>>28u)/15.;}
`
