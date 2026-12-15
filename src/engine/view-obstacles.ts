import { surfaceAt, type Boulder } from './rocks.js'
import { scarpPoint, type Scarp } from './scarps.js'
import type { Ground } from './adaptive.js'

// Static sphere envelope used by both ordinary boulders and fallen blocks.
// Bin along X so a long tracking shot never visits all rocks per frame.
export function stoneTop(stones: readonly Boulder[]) {
  const bins = new Map<number, Boulder[]>()
  const radius = (s: Boulder) => Math.max(...s.scale) * 0.86 + 0.1
  for (const stone of stones) {
    const x = stone.center[0],
      r = radius(stone)
    for (let j = Math.floor((x - r) / 32); j <= Math.floor((x + r) / 32); j++) {
      const list = bins.get(j)
      if (list) list.push(stone)
      else bins.set(j, [stone])
    }
  }
  return (x: number, z: number) => {
    let top = -Infinity
    const blocks = bins.get(Math.floor(x / 32))
    if (blocks)
      for (const stone of blocks) {
        const [a, b, c] = stone.center
        const r = radius(stone)
        const d = r * r - (a - x) ** 2 - (c - z) ** 2
        if (d > 0) top = Math.max(top, b + Math.sqrt(d))
      }
    return top
  }
}

// Inverse-project the eye into the scan's XZ chart. The warp moves
// vertices only along Y after this affine placement, so all outcrops
// share one spatial index. Interpolate the transformed triangle heights,
// never the raw scan height or a box enclosing an entire escarpment.
export function cliffTop(
  terrain: Ground,
  sites: Scarp[],
  p: Float32Array,
  indices: Uint32Array,
  rim?: Uint8Array,
) {
  const cells = new Map<number, number[]>()
  const cell = (v: number) => Math.floor(v / 4)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3
    const x0 = cell(Math.min(p[a], p[b], p[c]))
    const x1 = cell(Math.max(p[a], p[b], p[c]))
    const z0 = cell(Math.min(p[a + 2], p[b + 2], p[c + 2]))
    const z1 = cell(Math.max(p[a + 2], p[b + 2], p[c + 2]))
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const key = x * 1024 + z
        const bin = cells.get(key)
        if (bin) bin.push(i)
        else cells.set(key, [i])
      }
  }
  const bed = (x: number, z: number) => surfaceAt(terrain, x, z)
  const cached = sites.map(() => new Map<number, number>())
  function height(site: number, j: number) {
    const hits = cached[site]
    if (!hits.has(j)) hits.set(j, scarpPoint(sites[site], p[j], p[j + 1], p[j + 2], bed, rim?.[j / 3]).y)
    return hits.get(j)!
  }
  return (x: number, z: number) => {
    let top = -Infinity
    for (let k = 0; k < sites.length; k++) {
      const s = sites[k]
      const dx = x - s.x,
        dz = z - s.z
      if (Math.abs(dx) > s.span || Math.abs(dz) > s.span) continue
      const u = ((dx * s.nz - dz * s.nx) * 130) / s.span
      const v = ((dx * s.nx + dz * s.nz) * 130) / (s.span * s.depth) + 62
      const bin = cells.get(cell(u) * 1024 + cell(v))
      if (!bin) continue
      for (const i of bin) {
        const a = indices[i] * 3,
          b = indices[i + 1] * 3,
          c = indices[i + 2] * 3
        const bx = p[b] - p[a],
          bz = p[b + 2] - p[a + 2],
          cx = p[c] - p[a],
          cz = p[c + 2] - p[a + 2]
        const area = bx * cz - cx * bz
        if (!area) continue
        const du = u - p[a],
          dv = v - p[a + 2]
        const m = (du * cz - dv * cx) / area,
          n = (dv * bx - du * bz) / area
        if (m < 0 || n < 0 || m + n > 1) continue
        top = Math.max(top, height(k, a) * (1 - m - n) + height(k, b) * m + height(k, c) * n)
      }
    }
    return top
  }
}
