// Diffuse only. Cycles also consumes the normal/roughness/metallic atlas.
// The colour sheet is decoded once and shared by all placements and tile workers.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import model from '../../assets/polar-relay/aircon.json' with { type: 'json' }
import { dot, sub, type Vec } from '../../../../packages/reference/src/math'
import type { Placement } from './instances'

export const aircon = model
export const unitScale = aircon.grid
export type Coating = {
  size: number
  rgba: Uint8Array
  hashes: Record<string, string>
}
let sheet: Coating | undefined

export function coating(): Coating {
  if (sheet) return sheet
  const hashes: Record<string, string> = {}
  function load(file: string) {
    const bytes = readFileSync(new URL('../../assets/polar-relay/' + file, import.meta.url))
    hashes[file] = createHash('sha256').update(bytes).digest('hex')
    return bytes
  }
  const { width, height, data } = PNG.sync.read(load('aircon-color.png'))
  if (width !== 512 || height !== 512) throw new Error('Expected two stacked condenser coatings')
  load('aircon-surface.png')
  load('aircon.json')
  const rgba = new Uint8Array(new SharedArrayBuffer(data.length))
  rgba.set(data)
  return (sheet = { size: width, rgba, hashes })
}

export const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const x = i / 255
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
})

export function coatingAt(
  atlas: Coating,
  item: Placement<string>,
  face: number,
  point: Vec,
): Vec | undefined {
  const slot = aircon.projections[face]
  if (!slot) return
  const delta = sub(point, item.p)
  const x = dot(delta, item.u) / dot(item.u, item.u)
  const y = dot(delta, item.v) / dot(item.v, item.v)
  const z = dot(delta, item.w) / dot(item.w, item.w)
  const project = ([a, b, c, d]: number[]) => a * x + b * y + c * z + d
  const [u, v] = aircon.views[slot - 1]
  // The PNG is top-down, the Blender UV origin is at the bottom left.
  // Four texels of gutter surround every tile, including each half's edges.
  const { size, rgba } = atlas
  const s = project(u) * size - 0.5,
    t = (1 - project(v)) * size - 0.5
  const i = Math.floor(s),
    j = Math.floor(t)
  const a = s - i,
    b = t - j
  const at = (j * size + i) * 4
  const wear = (item.wear ?? 0) / 255
  function sample(k: number) {
    const upper = linear[rgba[k]] * (1 - a) + linear[rgba[k + 4]] * a
    k += size * 4
    return upper * (1 - b) + (linear[rgba[k]] * (1 - a) + linear[rgba[k + 4]] * a) * b
  }
  function mix(k: number) {
    return sample(at + k) * (1 - wear) + sample(at - size * size * 2 + k) * wear
  }
  return [mix(0), mix(1), mix(2)]
}
