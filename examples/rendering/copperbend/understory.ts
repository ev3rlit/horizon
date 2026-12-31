import * as representation from '@everlight/rendering/representation'
import { distance, field, grid, rootAddress, sampleAt, saturate, type Basin } from './basin'
import { sections } from './sections'
import { rank } from './packing'
import type { Pose } from './route'

/** Ground quadrats, not a population of individual grass objects. Each layer
 * reuses the same four heights as the terrain, down to its triangle diagonal. */
export const populations = {
  blades: { side: 24, reach: 12, per: 6, knots: 4 },
  flowers: { side: 14, reach: 24, per: 1, knots: 0 },
  tufts: { side: 23, reach: 49, per: 1, knots: 3 },
  drifts: { side: 8, reach: 164, per: 1, knots: 2 },
} as const
export type Stand = keyof typeof populations
export const strata = Object.keys(populations) as Stand[]
export const undergrowth = (key: string): key is Stand => Object.hasOwn(populations, key)
export function bedTable<T>(init: (key: Stand) => T) {
  return Object.fromEntries(strata.map((key) => [key, init(key)])) as Record<Stand, T>
}
export function reachScale(h: number, fov: number) {
  return Math.min(maxScale, Math.sqrt(((h / 1080) * Math.tan(0.91 / 2)) / Math.tan(fov / 2)))
}
export const maxScale = 1.48
export const capacity = 9216
// Each 4x4 group in the 8x8 drift grid nominates one taller clump. Its
// projected one-metre extent, not the distance of the last local bed,
// determines when only the area sample is needed.
export const groupSide = 4
export const perCell = (populations.drifts.side / groupSide) ** 2
export const pointLimit = 1.12
export const pixelSlope = (h: number, fov: number) => (2 * Math.tan(fov * 0.5)) / h
export function plumeMesh() {
  const output = new Uint32Array(grid.tile * grid.tile * perCell * 6)
  for (let i = 0; i < output.length / 6; i++) {
    const a = i * 4
    output.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6)
  }
  return output
}
export const flowerParts = { stem: 4, leaves: 5, petals: 12, seeds: 2 }
export const nodesPerFlower =
  2 * flowerParts.stem + 4 * (flowerParts.leaves + flowerParts.petals + flowerParts.seeds)
export function quadratMesh(key: Stand) {
  const { side, per, knots } = populations[key]
  const mesh: number[] = []
  const strip = (a: number, n: number) => {
    for (let j = 0; j < n - 1; j++, a += 2) mesh.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
  }
  for (let i = 0; i < (side * side * per) / sections(key); i++) {
    if (key === 'flowers') {
      const a = i * nodesPerFlower
      strip(a, flowerParts.stem)
      for (let j = 2 * flowerParts.stem; j < nodesPerFlower; j += 4) strip(a + j, 2)
    } else strip(i * knots * 2, knots)
  }
  return new Uint32Array(mesh)
}
type Sphere = { x: number; y: number; s: number; radius: number }
export function plantingBeds(land: Basin) {
  // Each triangle gets a byte in the existing record. The root margin
  // keeps (0,0) free to mean an empty triangle.
  const roots = new Uint16Array(grid.side * grid.side)
  const order = new Uint32Array(2 * roots.length)
  for (const { trees } of land.patches)
    for (let n = 0; n < trees.length; n += 4) {
      const x = sampleAt(trees[n]),
        z = sampleAt(trees[n + 2] - grid.center)
      const i = Math.floor(x),
        j = Math.floor(z)
      const address = rootAddress(x, z)
      order[address] = rank(
        Math.round(trees[n] * 16) + 65536,
        Math.round((trees[n + 2] - grid.center) * 16) + 65536,
      )
      const xy = Math.round((x - i) * 15) | (Math.round((z - j) * 15) << 4)
      roots[address >>> 1] |= xy << ((address & 1) * 8)
    }
  const variation = field(land.key + 7921)
  const coords = Float32Array.from({ length: grid.side }, (_, i) => distance(i))
  const last = grid.side - 1
  const read = (i: number, j: number) => {
    const id = j * grid.side + i
    const a = id * 4
    const encoded = (k: number) => (land.map[k] << 8) | land.map[k + 1]
    const b = a + 4 * grid.side
    const h00 = encoded(a),
      h10 = encoded(a + 4),
      h01 = encoded(b),
      h11 = encoded(b + 4)
    const lo = Math.min(h00, h10, h01, h11) / 16 - 32,
      hi = Math.max(h00, h10, h01, h11) / 16 - 32
    if (hi < 0.14 || lo > 760) return
    const x = (coords[i] + coords[i + 1]) * 0.5,
      s = grid.center + (coords[j] + coords[j + 1]) * 0.5
    const dx = coords[i + 1] - coords[i],
      ds = coords[j + 1] - coords[j]
    if (dx > 16 || ds > 16) return
    const shade = (k: number) =>
      Math.round(
        ((land.map[a + k] + land.map[a + 4 + k] + land.map[b + k] + land.map[b + 4 + k]) * 63) / 1020,
      )
    const cover = shade(3),
      sun = shade(2)
    const cold = saturate(
      0.48 + variation(x * 0.012, s * 0.012) * 0.48 + variation(x * 0.037, s * 0.037) * 0.19,
    )
    const bloom = saturate(0.47 + variation(s * 0.064, x * 0.064 + 33) * 0.56)
    // Match the plume shader's four corner samples. Low nibbles of B/A
    // share the water and cover history used by the terrain.
    const { pixels } = land.fields
    const mean = (offset: number) =>
      Math.round(
        ((pixels[a + offset] & 15) +
          (pixels[a + 4 + offset] & 15) +
          (pixels[b + offset] & 15) +
          (pixels[b + 4 + offset] & 15)) *
          0.25,
      )
    const record = Uint32Array.of(
      i | (j << 10) | (sun << 20) | (cover << 26),
      h00 | (h10 << 16),
      h01 | (h11 << 16),
      roots[id] |
        (Math.round(cold * 15) << 16) |
        (Math.round(bloom * 15) << 20) |
        (mean(2) << 24) |
        (mean(3) << 28),
    )
    // Thinning follows each stem independently. Only the first survivor
    // and the fully cleared bed can differ from the original page.
    const page = representation.instancePage(record, 4)
    const first = roots[id] & 255 ? order[2 * id] / 4294967296 : 1
    const second = roots[id] & 65280 ? order[2 * id + 1] / 4294967296 : 1
    let open: typeof page | undefined, partial: typeof page | undefined
    function pageAt(density: number) {
      if (!roots[id] || density === 1) return page
      const keep = (first < density ? 255 : 0) | (second < density ? 65280 : 0)
      const mask = roots[id] & keep
      if (mask === roots[id]) return page
      record[3] = (record[3] & 0xffff0000) | mask
      if (!mask) return (open ??= representation.instancePage(record, 4))
      return (partial ??= representation.instancePage(record, 4))
    }
    return {
      id,
      x,
      s,
      y: (lo + hi) / 2 + 0.6,
      radius: Math.hypot(dx * 0.5, ds * 0.5, (hi - lo) * 0.5) + 2.6,
      pageAt,
    }
  }
  type Bed = ReturnType<typeof read>
  const cache = new Map<number, Bed>()
  let revision = land.fields.revision
  const pages: Record<Stand, representation.InstancePage[]> = bedTable(() => [])
  function update(eye: Pose, inside: (p: Sphere) => boolean, scale: number, density = 1) {
    if (revision !== land.fields.revision) {
      cache.clear()
      revision = land.fields.revision
    }
    const outer = populations.drifts.reach * scale + 12
    const lo = (m: number) => Math.max(0, Math.floor(sampleAt(m - outer)))
    const high = (m: number) => Math.min(last, Math.ceil(sampleAt(m + outer)))
    const x0 = lo(eye.x),
      x1 = high(eye.x),
      s0 = lo(eye.s - grid.center),
      s1 = high(eye.s - grid.center)
    const next: typeof pages = bedTable(() => [])
    if (scale > 0 && eye.y < 760 + outer) {
      for (let j = s0; j < s1; j++)
        for (let i = x0; i < x1; i++) {
          const id = j * grid.side + i
          if (!cache.has(id)) cache.set(id, read(i, j))
          const p = cache.get(id)
          if (!p || !inside(p)) continue
          const d = Math.sqrt((eye.x - p.x) ** 2 + (eye.y - p.y) ** 2 + (eye.s - p.s) ** 2) - p.radius
          const page = p.pageAt(density)
          for (const key of strata) if (d < populations[key].reach * scale) next[key].push(page)
        }
    }
    // Bounded CPU reuse after long manual traversals. Eviction cannot
    // invalidate pages still strongly held by the view's submitted draw.
    if (cache.size > capacity * 2) {
      for (const id of cache.keys()) {
        const x = id % grid.side,
          z = Math.floor(id / grid.side)
        if (x < x0 - 2 || x >= x1 + 2 || z < s0 - 2 || z >= s1 + 2) cache.delete(id)
      }
    }
    for (const key of strata) {
      const a = pages[key],
        b = next[key]
      if (a.length !== b.length || a.some((p, i) => p !== b[i])) pages[key] = b
    }
    return pages
  }
  return { read, update }
}
