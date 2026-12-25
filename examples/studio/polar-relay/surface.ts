// Diffuse reflectance for the CPU reference integrator. Evaluate the packed
// sRGB layers in linear light. Normal, specular and height maps remain
// separate data channels for the interactive and Cycles materials.
import { add, dot, mul, scale, type Vec } from '../../../packages/reference/src/math'
import type { Atlas, Library } from './scene'
import { exposed } from './cover'

const clamp = (x: number) => Math.min(1, Math.max(0, x))
function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
function mix(a: Vec, b: Vec, t: number) {
  return add(scale(a, 1 - t), scale(b, t))
}
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const five = Float64Array.from({ length: 32 }, (_, i) => linear(i / 31))
const six = Float64Array.from({ length: 64 }, (_, i) => linear(i / 63))

export function sampler({ size, count, layers }: Atlas, bytes: Uint8Array) {
  if (bytes.length !== size * size * 7 * count || size < 1 || (size & (size - 1)) !== 0)
    throw Error('Invalid surface bank')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const mask = size - 1,
    area = size * size
  return (slot: number, u: number, v: number): Vec => {
    const base = layers[slot].layer * area * 7
    const x = u * size - 0.5,
      y = v * size - 0.5,
      i = Math.floor(x),
      j = Math.floor(y)
    const a = x - i,
      b = y - j
    const texel = (s: number, t: number) =>
      view.getUint16(base + 2 * ((s & mask) + (t & mask) * size), true)
    const aa = texel(i, j),
      ab = texel(i + 1, j),
      ba = texel(i, j + 1),
      bb = texel(i + 1, j + 1)
    const channel = (shift: number, table: Float64Array) => {
      const m = table.length - 1
      return (
        (1 - b) * ((1 - a) * table[(aa >> shift) & m] + a * table[(ab >> shift) & m]) +
        b * ((1 - a) * table[(ba >> shift) & m] + a * table[(bb >> shift) & m])
      )
    }
    return [channel(11, five), channel(5, six), channel(0, five)]
  }
}
export type Maps = { library: Library; fields: Uint8Array; finishes: Uint8Array; altitude: Uint16Array }
const tiles = [0, 0, 3, 4, 8, 6, 8, 9, 2, 4, 6, 7, 5, 5, 0]
const metres = [2.18, 2.19, 2.37, 2.52, 1.45, 0.56, 2.25, 2.3, 1.78, 2]
const distance = (v: number, w: number) => Math.abs(v - Math.round(v / w) * w)
export function surface({ library, fields, finishes, altitude }: Maps, colors: readonly Vec[]) {
  const tile = sampler(library.fields, fields)
  const hardware = sampler(library.finishes, finishes)
  const powder = (p: Vec) => mix([0.8, 0.955, 1], tile(0, p[0] * 0.459, -p[2] * 0.459), 0.34)
  function drift(p: Vec, pressure: number) {
    const u = p[0] * 0.459,
      v = -p[2] * 0.459
    const packed = smooth(0.08, 0.72, pressure)
    const scrape = 1 - smooth(0.019, 0.102, p[1] / 0.255)
    let rgb = powder(p)
    if (packed > 0) rgb = mix(rgb, tile(1, u + 0.6, v + 1.2), packed * 0.68)
    if (scrape > 0)
      rgb = mix(rgb, mix(tile(2, u * 0.91, v * 0.91), [0.078, 0.128, 0.15], 0.74), scrape * 0.75)
    return mix(rgb, [0.12, 0.172, 0.21], smooth(0.49, 0.92, pressure) * 0.54)
  }
  function metal(mat: number, p: Vec, n: Vec) {
    if (mat <= 1 || mat === 14) return powder(p)
    if (mat === 8) return scale(colors[mat], 0.69)
    const tex = tiles[mat],
      size = metres[tex]
    const x = Math.abs(n[0]),
      y = Math.abs(n[1]),
      z = Math.abs(n[2])
    const u = y >= Math.max(x, z) ? p[0] : x > z ? -Math.sign(n[0]) * p[2] : Math.sign(n[2]) * p[0]
    const v = y >= Math.max(x, z) ? -Math.sign(n[1]) * p[2] : p[1]
    const base = tile(tex, u / size, v / size)
    const gain = tex === 3 ? 0.055 : tex === 4 ? 0.073 : tex === 5 ? 0.056 : 0.143
    const tint: Vec = mat === 11 ? [0.29, 0.37, 0.45] : mat >= 12 ? [0.15, 0.23, 0.26] : colors[mat]
    let rgb = mix(scale(tint, 0.48 + 0.89 * clamp(dot(base, [0.24, 0.68, 0.08]) / gain)), base, 0.13)
    if (mat === 2 || mat === 3) {
      const a = distance(p[0] - p[2], 1.79),
        b = distance(p[1] + 36.16, 2.38)
      const bolt = Math.hypot(a - 0.038, distance(p[1] + 43.104 - 0.17, 0.34))
      rgb = scale(
        mul(rgb, [0.51, 0.72, 0.76]),
        (0.45 + 0.55 * smooth(0.003, 0.016, Math.min(a, b))) *
          (0.28 + 0.72 * smooth(0.008, 0.016, bolt)),
      )
    }
    return rgb
  }
  function equipment(slot: number, u: number, v: number, wear: number) {
    const info = library.finishes.layers[slot]
    let rgb = hardware(slot, u, v)
    if (info.asset === 'exterior_aircon_unit')
      rgb = mix([0.67, 0.69, 0.65], rgb, 0.54 + (0.46 * wear) / 255)
    if (info.name.endsWith('_brick_doors')) rgb = mul(rgb, [0.26, 0.36, 0.43])
    return info.glass ? mix(rgb, [0.03, 0.068, 0.085], 0.57) : rgb
  }
  function coat(rgb: Vec, p: Vec, n: Vec) {
    if (n[1] <= 0.32 || !exposed(altitude, p, 0.105)) return rgb
    return mix(rgb, powder(p), smooth(0.32, 1, n[1]))
  }
  return { drift, metal, equipment, coat }
}
