import { random, saturate } from './basin'
import { wgsl } from '@everlight/rendering'

export const atlas = { rind: 256, lamina: 192 } as const
export type Specimens = Record<keyof typeof atlas, Uint8Array>

/** Keep the measured luminance and two tangent-space slopes in RGB. The
 * silhouette, not a fourth colour channel, participates in mip downsampling.
 * The same layout serves wide leaves, eight grass strips and the trunk. */
export function packSurface(colour: Uint8ClampedArray, normal: Uint8ClampedArray, side: number) {
  const length = 4 * side * side
  if (colour.length !== length || normal.length !== length) throw Error('Unpaired vegetation scans')
  const out = new Uint8Array(length)
  for (let p = 0; p < length; p += 4) {
    out[p] = Math.round(0.29 * colour[p] + 0.61 * colour[p + 1] + 0.1 * colour[p + 2])
    out[p + 1] = normal[p]
    out[p + 2] = normal[p + 1]
    out[p + 3] = colour[p + 3]
  }
  return out
}

// Three seed heads occupy the bottom third of the leaf half. Resample both
// rows of leaf specimens before writing the awns. Never cross a tile edge.
export function seedHeads(scans: Uint8Array) {
  const width = atlas.lamina
  if (scans.length !== width * width * 4) throw Error('Bad lamina atlas')
  const stem = scans.slice()
  const stride = width * 4
  for (let y = 0; y < width; y++) {
    const at = (y + 0.5) * stride
    if (y >= 128) stem.fill(0, at, at + stride / 2)
    else {
      const from = (Math.floor(y * 1.5) + 0.5) * stride
      const first = y % 2 ? 1 : 2
      for (let i = 0; i < stride / 2; i++)
        stem[at + i] = (scans[from + i] * first + scans[from + stride + i] * (3 - first) + 1) / 3
    }
  }
  const next = random(257)
  for (let kind = 0; kind < 3; kind++) {
    const offset = 128 * width + 96 + kind * 32
    function plot(x: number, y: number, size: number, tone: number, silk: number) {
      for (let j = Math.max(1, Math.floor(y - size)); j <= Math.min(62, y + size + 1); j++) {
        for (let i = Math.max(1, Math.floor(x - size)); i <= Math.min(30, x + size + 1); i++) {
          const alpha = saturate(size + 0.54 - Math.hypot(i - x, j - y))
          if (!alpha) continue
          const p = (offset + j * width + i) * 4
          const a = alpha + ((1 - alpha) * stem[p + 3]) / 255
          const weight = alpha / a
          const blend = (c: number, s: number) =>
            Math.round(stem[p + c] * (1 - weight) + 255 * saturate(s) * weight)
          stem[p] = blend(0, tone + 0.21 * (x - i))
          stem[p + 1] = blend(1, silk)
          stem[p + 2] = blend(2, 0.7 + (y - j) * 0.23)
          stem[p + 3] = Math.round(255 * a)
        }
      }
    }
    const curve = (t: number) => 15.5 + (kind - 1) * t * t * 3 + 0.64 * Math.sin(4 * t)
    for (let i = 0; i < 100; i++) {
      const t = i / 100
      plot(curve(t), 62 - t * 55, 0.66 - 0.41 * t, 0.44, 0)
    }
    const count = [23, 36, 54][kind]
    for (let j = 0; j < count; j++) {
      const t = (j + next()) / count
      const dir = j % 2 ? 1 : -1
      const dx = dir * (0.51 + 0.49 * next()) * [11, 5, 3][kind] * (1 - 0.66 * t * t)
      const dy = (4 + 10 * next()) * (1 - 0.5 * t)
      const tint = 0.36 + next() * 0.52
      const spike = 0.44 + 0.4 * next()
      for (let k = 0; k <= 24; k++) {
        const f = k / 20
        const seed = Math.max(0, 1 - ((f - spike) * 6) ** 2)
        const x = curve(t) + dx * f
        const y = 58 - 48 * t - dy * f * (1.3 - 0.39 * f)
        plot(x, y, 0.22 + seed * 0.68, tint * (0.65 + 0.48 * f), f)
        if (f > spike) plot(x + dir * (f - spike) * 3, y - 2, 0.14, 0.95, 1)
      }
    }
  }
  return stem
}

/** Clamp independently at every mip. No borrowing the edge of the next
 * species in the atlas when a blade becomes subpixel. */
export const specimen = wgsl`
fn organ(uv:vec2f, start:vec2f, span:vec2f, lod:f32)->vec4f {
 // Strip widths of 12, 24 and 32 remain aligned through mips 2, 3 and 4.
 let limit=select(2.,select(3.,4.,span.x>=32.),span.x>=24.);
 let level=clamp(lod,0.,limit);
 let pad=.5*exp2(ceil(level));
 let pixel=start+clamp(uv*span,vec2f(pad),span-pad);
 return textureSampleLevel(lamina,tiled,pixel/192.,level);
}
fn leafScan(uv:vec2f, tile:f32, mip:f32)->vec4f {
 let corner=vec2f(96.+(tile%4.)*24.,floor(tile*.25)*64.);
 return organ(uv,corner,vec2f(24.,64.),mip);
}
`
