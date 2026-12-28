import { EngineFault } from '../../engine'
import type { ScatterPlan, ScatterArea, ScatterSources } from '../../features/scatter'
import type { Instance } from '../../scene/types'
import { fail } from '../../ir/fault'

/** Recursively restrict only the core area. The scatter plan still computes its own halo.
 * A permanent edit is keyed by birth ID, not a transient leaf number. */
export function ownedSites(
  plan: ScatterPlan,
  area: ScatterArea,
  sources: ScatterSources,
  edits: ReadonlyMap<string, Instance | null> = new Map(),
) {
  const rows: Instance[] = []
  const pending = [{ ...area, depth: 0 }]
  let splits = 0
  while (pending.length) {
    const { minX, minZ, maxX, maxZ, depth } = pending.pop()!
    const result = plan.place({ minX, minZ, maxX, maxZ }, sources)
    if (result.ok) {
      for (const i of result.value) if (!edits.has(i.id)) rows.push(i)
      continue
    }
    if (result.error.code !== 'render.scatterBudget' || depth >= 16) throw new EngineFault(result.error)
    const midX = (minX + maxX) / 2,
      midZ = (minZ + maxZ) / 2
    if (midX <= minX || midX >= maxX || midZ <= minZ || midZ >= maxZ) throw new EngineFault(result.error)
    for (const [x, x1] of [
      [minX, midX],
      [midX, maxX],
    ])
      for (const [z, z1] of [
        [minZ, midZ],
        [midZ, maxZ],
      ])
        pending.push({ minX: x, minZ: z, maxX: x1, maxZ: z1, depth: depth + 1 })
    splits++
  }
  for (const [id, edit] of edits) {
    if (!edit) continue
    if (edit.id !== id) fail('farOwnership', [id], 'A move retains its birth id.')
    const [x, , z] = edit.position
    if (x >= area.minX && x < area.maxX && z >= area.minZ && z < area.maxZ) rows.push(edit)
  }
  return { sites: rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), splits }
}

export type TileKey = readonly [level: number, x: number, z: number]
export type TextureSlot = Readonly<{ index: number; generation: number }>
export type TexturePage =
  | Readonly<{ address: TileKey; slot: TextureSlot; pixels: Float32Array }>
  | Readonly<{ address: TileKey; empty: true }>
/** Sparse physical table. Null means pending, empty is certified by this source version.
 * The halo is an actual copy of neighbouring field values, never an unrelated atlas page. */
export function sparseTable(width: number, halo: number, pages: readonly TexturePage[]) {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(halo) || halo < 1)
    fail('farTexture', [], 'Expected a positive tile width and halo.')
  const side = width + 2 * halo
  const entries = new Map<string, TexturePage>()
  const occupied = new Set<number>()
  for (const p of pages) {
    const key = p.address.join(',')
    if (!p.address.every(Number.isSafeInteger) || p.address[0] < 0 || entries.has(key))
      fail('farTexture', [key], 'Duplicate or invalid virtual page.')
    if ('slot' in p) {
      if (p.pixels.length !== side ** 2 || occupied.has(p.slot.index))
        fail('farTexture', [key], 'Invalid scalar atlas slot or halo.')
      occupied.add(p.slot.index)
    }
    entries.set(key, p)
  }
  function lookup(
    x: number,
    z: number,
    mip: number,
    last: number,
    generation: (index: number) => number,
  ) {
    if (
      !Number.isInteger(mip) ||
      mip < 0 ||
      !Number.isInteger(last) ||
      last < mip ||
      last > 52 ||
      !Number.isFinite(x + z)
    )
      fail('farTexture', [], 'Invalid sampling domain.')
    for (let l = mip; l <= last; l++) {
      const u = x / 2 ** l,
        v = z / 2 ** l
      const i = Math.floor(u / width),
        j = Math.floor(v / width)
      const tile = entries.get([l, i, j].join(','))
      if (!tile) continue
      if ('empty' in tile) return { level: l, empty: true } as const
      if (tile.slot.generation !== generation(tile.slot.index)) continue
      const a = u - i * width + halo,
        b = v - j * width + halo
      const at = Math.floor(a) + side * Math.floor(b),
        fx = a % 1,
        fy = b % 1
      const row = (k: number) => tile.pixels[k] * (1 - fx) + tile.pixels[k + 1] * fx
      return {
        level: l,
        slot: tile.slot,
        value: row(at) * (1 - fy) + row(at + side) * fy,
        empty: false,
      } as const
    }
    return null
  }
  return { lookup }
}
export function texturePage(
  address: TileKey,
  slot: TextureSlot,
  width: number,
  halo: number,
  sample: (x: number, z: number, mip: number) => number,
): TexturePage {
  const side = width + 2 * halo
  const [mip, x, z] = address
  const pixels = new Float32Array(side * side)
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++)
      pixels[j * side + i] = sample(
        (x * width + i - halo) * 2 ** mip,
        (z * width + j - halo) * 2 ** mip,
        mip,
      )
  return { address, slot, pixels }
}

function hash(i: number, j: number, seed: number) {
  let x = Math.imul(i, 0x4f9939f5) ^ Math.imul(j, 0x1ef1565b) ^ seed
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}
const smooth = (x: number) => x * x * (3 - 2 * x)
/** Four overlapping lattice images. Use the same returned taps for every material channel. */
export function tileSample(u: number, v: number, seed: number) {
  const i = Math.floor(u),
    j = Math.floor(v),
    x = smooth(u - i),
    y = smooth(v - j)
  return [0, 1, 2, 3].map((k) => {
    const p = i + (k & 1),
      q = j + (k >> 1)
    const r = hash(p, q, seed)
    const c = [1, 0, -1, 0][r % 4],
      s = [0, 1, 0, -1][r % 4]
    const a = c * (u - p) - s * (v - q) + ((r >>> 2) & 32767) / 32768
    const b = s * (u - p) + c * (v - q) + (r >>> 17) / 32768
    return {
      u: a - Math.floor(a),
      v: b - Math.floor(b),
      weight: (k & 1 ? x : 1 - x) * (k & 2 ? y : 1 - y),
      normal: (nx: number, ny: number) => [c * nx + s * ny, c * ny - s * nx] as const,
    }
  })
}

export function stampNeighbors(u: number, v: number, seed: number) {
  const decals: { x: number; z: number; priority: number }[] = []
  for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++)
    for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) {
      const key = hash(i, j, seed)
      const x = i + (key & 65535) / 65536,
        z = j + (key >>> 16) / 65536
      if (Math.hypot(u - x, v - z) <= 1) decals.push({ x, z, priority: hash(i, j, seed + 1) })
    }
  return decals.sort((a, b) => a.priority - b.priority || a.x - b.x || a.z - b.z)
}
export function blendMaterial(footprint: number, bands: readonly number[]) {
  if (
    !Number.isFinite(footprint) ||
    footprint < 0 ||
    !bands.length ||
    bands.some((x, k) => !Number.isFinite(x) || x < 0 || (k > 0 && x <= bands[k - 1]))
  )
    fail('farMaterial', [], 'Expected increasing projected footprints.')
  const i = bands.findIndex((x) => x > footprint)
  const weights = bands.map(() => 0)
  if (i <= 0) weights[i === 0 ? 0 : bands.length - 1] = 1
  else {
    weights[i] = smooth((footprint - bands[i - 1]) / (bands[i] - bands[i - 1]))
    weights[i - 1] = 1 - weights[i]
  }
  return weights
}
