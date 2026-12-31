import * as representation from '@everlight/rendering/representation'
import { grid, type Basin, type Patch } from './basin'
import type { Pose } from './route'
import { pack, thinning } from './packing'
import {
  bedTable,
  plantingBeds,
  strata,
  undergrowth,
  quadratMesh,
  capacity as bedCapacity,
  reachScale,
  pixelSlope,
  pointLimit,
  plumeMesh,
  maxScale,
} from './understory'
import { boughIndices, twigIndices, budIndices, budReach, twigReach } from './ramification'
import { riverBars, stoneIndices, willowIndices } from './bars'
import { planting, type Cover, forms, forward, policy, type Form } from './forest'
import { extent, lightBounds, shadowOrigin } from './sun'

export function indices(size: number) {
  const mesh = new Uint32Array(size * size * 6)
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const a = j * (size + 1) + i
      mesh.set([a, a + 1, a + size + 1, a + 1, a + size + 2, a + size + 1], 6 * (j * size + i))
    }
  return mesh
}
export const layers = [
  'valley',
  'banks',
  'willows',
  ...forms,
  'buds',
  'twigs',
  ...strata,
  'plumes',
  'casters',
] as const
export type Layer = (typeof layers)[number]
export function frustum(eye: Pose, aspect = 16 / 9) {
  const a = Math.cos(eye.yaw),
    b = Math.sin(eye.yaw)
  const c = Math.cos(eye.pitch),
    d = Math.sin(eye.pitch)
  const ty = Math.tan(eye.fov / 2),
    tx = ty * aspect
  const ax = Math.hypot(1, tx),
    ay = Math.hypot(1, ty)
  return (patch: Pick<Patch, 'x' | 'y' | 's' | 'radius'>) => {
    const dx = patch.x - eye.x,
      dy = patch.y - eye.y,
      ds = patch.s - eye.s
    const right = dx * a - ds * b,
      front = dx * b + ds * a
    const z = c * front + d * dy,
      up = c * dy - d * front
    const r = patch.radius
    return z + r > 0.1 && Math.abs(right) < z * tx + r * ax && Math.abs(up) < z * ty + r * ay
  }
}
function packet(p: Patch) {
  let loX = Infinity,
    hiX = -Infinity,
    loS = Infinity,
    hiS = -Infinity
  for (let t = 0; t < p.trees.length; t += 4) {
    const [x, s] = lightBounds(p.trees[t], p.trees[t + 1], p.trees[t + 2])
    loX = Math.min(loX, x)
    hiX = Math.max(hiX, x)
    loS = Math.min(loS, s)
    hiS = Math.max(hiS, s)
  }
  return { ...p, words: pack(p), loX: loX - 16, hiX: hiX + 84, loS: loS - 36, hiS: hiS + 16 }
}
type Cell = ReturnType<typeof packet>
function collect(cells: readonly Cell[], density: number) {
  let offset = 0
  const dst = new Uint32Array(cells.reduce((n, c) => n + c.words.length, 0))
  for (const { words } of cells) {
    if (density === 1) {
      dst.set(words, offset)
      offset += words.length
    } else {
      for (let i = 0; i < words.length; i += 2) {
        if (thinning(words[i], words[i + 1], density)) {
          dst[offset++] = words[i]
          dst[offset++] = words[i + 1]
        }
      }
    }
  }
  return dst.subarray(0, offset)
}
const same = (a: Cell[], b: Cell[]) => a.length === b.length && a.every((p, k) => p === b[k])
function groups(p: Cell) {
  const parts: number[][] = Array.from({ length: 16 }, () => [])
  for (let t = 0; t < p.trees.length; t += 4) {
    const x = p.trees[t],
      s = p.trees[t + 2]
    const a = Math.max(0, Math.min(3, Math.floor((x - p.x) / 58) + 2))
    const b = Math.max(0, Math.min(3, Math.floor((s - p.s) / 58) + 2))
    parts[4 * b + a].push(t)
  }
  return parts
    .filter((part) => part.length)
    .map((part) => {
      const words = new Uint32Array(part.length * 2)
      let x = 0,
        y = 0,
        s = 0
      part.forEach((t, i) => {
        words[2 * i] = p.words[t / 2]
        words[2 * i + 1] = p.words[t / 2 + 1]
        x += p.trees[t]
        y += p.trees[t + 1] + 11
        s += p.trees[t + 2]
      })
      x /= part.length
      y /= part.length
      s /= part.length
      let radius = 0
      for (const t of part) {
        radius = Math.max(
          radius,
          Math.hypot(x - p.trees[t], y - p.trees[t + 1] - 11, s - p.trees[t + 2]),
        )
      }
      return { ...p, x, y, s, radius: radius + 23, words }
    })
}
/** Only the closest subset of the selected boughs can carry round limbs
 * and secondary shoots. Work on their actual packed records. A sub-patch
 * shares the source patch's survey, but its draw is only a subset of it. */
function scions(
  cells: Cell[],
  eye: Pose,
  density: number,
  scale: number,
  inside: ReturnType<typeof frustum>,
) {
  const reach = twigReach * scale
  const twigs: number[] = [],
    buds: number[] = []
  const threshold = (budReach * scale) ** 2
  for (const cell of cells) {
    const a = cell.words
    for (let j = 0; j < a.length; j += 2) {
      const x = ((a[j] & 131071) - 65536) / 16
      const s = ((a[j + 1] & 131071) - 65536) / 16 + grid.center
      const horizontal = (x - eye.x) ** 2 + (s - eye.s) ** 2
      if (horizontal >= reach * reach) continue
      const y = ((a[j] >>> 17) & 16383) / 16
      const ht = ((a[j + 1] >>> 17) & 127) / 4
      const gap = Math.max(0, y - eye.y, eye.y - y - ht)
      if (horizontal + gap * gap >= reach * reach || !thinning(a[j], a[j + 1], density)) continue
      if (!inside({ x, y: y + 0.5 * ht, s, radius: ht * 0.95 + 1 })) continue
      twigs.push(a[j], a[j + 1])
      if (horizontal + gap * gap < threshold) buds.push(a[j], a[j + 1])
    }
  }
  return { twigs, buds }
}
export function selection(land: Basin, h: 1080 | 2160, transfer: 'full' | 'pages' = 'pages') {
  let patches = land.patches
  const cells = patches.map(packet)
  let bars = riverBars(land)
  let cohort = land.fields.stand.plan
  const groupsOf = new Map<Cell, Cell[]>()
  const tables = new Map<number, ReturnType<typeof policy>>()
  let beds = plantingBeds(land)
  const previous: Record<'valley' | Form | 'casters', Cell[]> = {
    valley: [],
    boughs: [],
    crowns: [],
    moments: [],
    casters: [],
  }
  let oldDensity = -1
  let plumes: Cell[] = []
  type Input = Float32Array | Uint32Array | readonly representation.InstancePage[]
  const data: Record<Layer, Input> = {
    valley: new Float32Array(0),
    banks: [],
    willows: [],
    plumes: new Uint32Array(0),
    buds: new Uint32Array(0),
    twigs: new Uint32Array(0),
    ...bedTable(() => []),
    boughs: [],
    crowns: [],
    moments: [],
    casters: [],
  }
  const lengths = {
    banks: 0,
    willows: 0,
    buds: 0,
    twigs: 0,
    boughs: 0,
    crowns: 0,
    moments: 0,
    casters: 0,
  }
  const filled = new WeakMap<Cell, representation.InstancePage>()
  let sparse = new WeakMap<Cell, representation.InstancePage>()
  function assign(key: Form | 'casters', cells: Cell[], density: number) {
    previous[key] = cells
    if (transfer === 'full') {
      const all = collect(cells, density)
      data[key] = all
      lengths[key] = all.length / 2
      return
    }
    const cache = density === 1 ? filled : sparse
    let count = 0
    data[key] = cells.map((cell) => {
      let page = cache.get(cell)
      if (!page) {
        page = representation.instancePage(density === 1 ? cell.words : collect([cell], density), 2)
        cache.set(cell, page)
      }
      count += page.count
      return page
    })
    lengths[key] = count
  }
  const capacity = {
    valley: cells.length,
    banks: bars.capacity,
    willows: bars.capacity,
    plumes: cells.length,
    // Two terrain triangles per square, including both edge squares on each axis.
    buds: 2 * (Math.ceil((2 * budReach * maxScale) / grid.pitch) + 2) ** 2,
    twigs: 2 * (Math.ceil((2 * twigReach * maxScale) / grid.pitch) + 2) ** 2,
    ...bedTable(() => bedCapacity),
    boughs: land.fields.capacity,
    crowns: land.fields.capacity,
    moments: land.fields.capacity,
    casters: land.fields.capacity,
  }
  function update(eye: Pose, density: number, cover: Cover = planting, terrainOnly = false) {
    if (patches !== land.patches) {
      land.patches.forEach((patch, i) => {
        if (patch === patches[i]) return
        groupsOf.delete(cells[i])
        cells[i] = packet(patch)
      })
      patches = land.patches
      if (cohort !== land.fields.stand.plan) {
        bars = riverBars(land)
        cohort = land.fields.stand.plan
      }
      beds = plantingBeds(land)
    }
    const { detail, farGrass } = cover
    const grass = cover.grass && !terrainOnly
    const inside = frustum(eye)
    const scale = reachScale(h, eye.fov)
    const ground = beds.update(eye, inside, grass ? scale : 0, density)
    for (const layer of ['banks', 'willows'] as const) {
      const pages = terrainOnly || (layer === 'willows' && !detail) ? [] : bars.at(eye, layer)
      if (pages.length !== data[layer].length || pages.some((p, j) => p !== data[layer][j])) {
        data[layer] = pages
        lengths[layer] = pages.reduce((n, p) => n + p.count, 0)
      }
    }
    for (const key of strata) data[key] = ground[key]
    const kept = cells.filter(inside)
    const reach = pointLimit / pixelSlope(h, eye.fov)
    const sampled =
      grass && farGrass
        ? kept.filter(
            (p) =>
              Math.hypot(p.x - eye.x, p.s - eye.s, p.y - eye.y) < reach + p.radius &&
              p.y - p.radius < 735 &&
              p.y + p.radius > 0,
          )
        : []
    if (!same(sampled, plumes)) {
      plumes = sampled
      data.plumes = new Uint32Array(plumes.length * 2)
      for (let i = 0; i < plumes.length; i++) {
        data.plumes[2 * i] = plumes[i].i
        data.plumes[2 * i + 1] = plumes[i].j
      }
    }
    const origin = shadowOrigin(eye, Math.max(0, land.height(eye.x, eye.s)))
    const [x, s] = origin
    const shade = terrainOnly
      ? []
      : cells.filter(
          (c) =>
            c.loX < x + extent / 2 &&
            c.hiX > x - extent / 2 &&
            c.loS < s + extent / 2 &&
            c.hiS > s - extent / 2,
        )
    const changed = oldDensity !== density
    if (changed) sparse = new WeakMap()
    if (!same(kept, previous.valley)) {
      previous.valley = kept
      data.valley = new Float32Array(kept.length * 4)
      for (let k = 0; k < kept.length; k++) {
        data.valley[k * 4] = kept[k].i
        data.valley[k * 4 + 1] = kept[k].j
      }
    }
    const bin = Math.floor(eye.fov * 32) / 32
    if (!tables.has(bin)) tables.set(bin, policy(h, bin))
    const table = tables.get(bin)!
    origin[2] = table.local
    origin[3] = table.distant
    const depth = forward(eye)
    const stands: Record<Form, Cell[]> = { boughs: [], crowns: [], moments: [] }
    for (const cell of terrainOnly ? [] : kept) {
      if (!cell.words.length) continue
      const form = table.at(depth(cell) - cell.radius)
      if (form !== 'boughs') stands[form].push(cell)
      else {
        if (!groupsOf.has(cell)) groupsOf.set(cell, groups(cell))
        for (const g of groupsOf.get(cell)!) if (inside(g)) stands[table.at(depth(g) - g.radius)].push(g)
      }
    }
    for (const key of forms)
      if (changed || !same(stands[key], previous[key])) {
        assign(key, stands[key], density)
      }
    const shoots = detail ? scions(stands.boughs, eye, density, scale, inside) : { buds: [], twigs: [] }
    for (const key of ['twigs', 'buds'] as const) {
      const next = shoots[key]
      if (next.length !== data[key].length || next.some((w, j) => w !== data[key][j])) {
        data[key] = Uint32Array.from(next)
        lengths[key] = next.length / 2
      }
    }
    if (changed || !same(shade, previous.casters)) {
      assign('casters', shade, density)
    }
    oldDensity = density
    return origin
  }
  const count = (id: Layer) =>
    id === 'plumes'
      ? plumes.length
      : id === 'valley'
        ? data[id].length / 4
        : undergrowth(id)
          ? data[id].length
          : lengths[id]
  const totals = () => ({
    boughs: count('boughs'),
    crowns: count('crowns'),
    moments: count('moments'),
    casters: count('casters'),
    twigs: count('twigs'),
    buds: count('buds'),
    ...bedTable(count),
    plumes: count('plumes'),
  })
  return {
    update,
    capacity,
    data,
    count,
    totals,
    mesh: {
      valley: indices(grid.tile),
      banks: stoneIndices(),
      willows: willowIndices(),
      plumes: plumeMesh(),
      ...bedTable(quadratMesh),
      crowns: indices(1),
      moments: indices(1),
      boughs: boughIndices(indices(6)),
      twigs: twigIndices(),
      buds: budIndices(),
      casters: indices(1),
    },
  }
}
