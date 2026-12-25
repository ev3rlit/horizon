// A two-level index. Model BVHs live in object space, the upper tree only
// indexes placement bounds and the handful of non-repeated triangles.
import { coatingAt } from './aircon'
import { bvh } from '../../../../packages/reference/src/bvh'
import { pack, Query, type Intersector } from '../../../../packages/reference/src/intersect'
import { at, dot, scale, sub, type Ray, type Vec } from '../../../../packages/reference/src/math'
import type { Scene, Triangle } from '../../../../packages/reference/src/scene'
import { transform, transformFace, type Placement as InstanceOf, type Station } from './instances'

// A production model may come from an external catalogue. The traversal
// needs indexed triangles and their bounds, not the author's scene schema.
type Placement = InstanceOf<string>
export type IndexedModel = Pick<Scene, 'faces'> & { data: Pick<Scene['data'], 'vertices'> }
export type IndexedStation = Pick<Station, 'scene' | 'coating'> & {
  library: Readonly<Record<string, IndexedModel> & { Block: IndexedModel }>
  placements: readonly Placement[]
}

type Bounds = { lo: number[]; hi: number[] }
type Instance = { item: Placement; axes: Vec[]; local: Intersector }
type Leaf = Bounds & ({ triangles: ReturnType<typeof pack> } | Instance)
type Node = Leaf | (Bounds & { left: Node; right: Node; axis: number })

function empty(): Bounds {
  return { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }
}
function extend(box: Bounds, low: readonly number[], high = low) {
  for (let i = 0; i < 3; i++) {
    box.lo[i] = Math.min(box.lo[i], low[i])
    box.hi[i] = Math.max(box.hi[i], high[i])
  }
}
function area(b: Bounds) {
  const x = b.hi[0] - b.lo[0],
    y = b.hi[1] - b.lo[1],
    z = b.hi[2] - b.lo[2]
  return x * y + y * z + x * z
}

// A count median separates adjacent bolts well but slices through long
// girders. Sweep surface-area costs on all axes once during construction.
function build(items: Leaf[]): Node {
  if (items.length === 1) return items[0]
  let best = Infinity,
    axis = 0,
    split = 1
  const sortBy = (k: number) => items.sort((a, b) => a.lo[k] + a.hi[k] - (b.lo[k] + b.hi[k]))
  const costs = new Float64Array(items.length)
  for (let k = 0; k < 3; k++) {
    sortBy(k)
    const a = empty(),
      b = empty()
    for (let i = 0; i < items.length - 1; i++) {
      extend(a, items[i].lo, items[i].hi)
      costs[i] = area(a) * (i + 1)
    }
    for (let i = items.length - 1; i > 0; i--) {
      extend(b, items[i].lo, items[i].hi)
      const cost = costs[i - 1] + area(b) * (items.length - i)
      if (cost < best) {
        best = cost
        axis = k
        split = i
      }
    }
  }
  sortBy(axis)
  const left = build(items.slice(0, split)),
    right = build(items.slice(split))
  const box = empty()
  extend(box, left.lo, left.hi)
  extend(box, right.lo, right.hi)
  return { ...box, left, right, axis }
}

function localRay({ item, axes }: Instance, ray: Ray): Ray {
  const o = sub(ray.origin, item.p),
    d = ray.direction
  const [x, y, z] = axes
  // Do not normalise d. t and the open shadow interval stay in world units.
  return { origin: [dot(x, o), dot(y, o), dot(z, o)], direction: [dot(x, d), dot(y, d), dot(z, d)] }
}

// Slabs for the unit cube, with the matching triangle of its indexed mesh.
// A ray inside a hollow section must see the exit, not a negative entry.
function block(ray: Ray, min: number, max: number) {
  const { origin: o, direction: d } = ray
  let near = -Infinity,
    far = Infinity,
    enter = 0,
    exit = 0
  for (let i = 0; i < 3; i++) {
    if (d[i] === 0) {
      if (o[i] < 0 || o[i] > 1) return null
      continue
    }
    const a = -o[i] / d[i],
      b = (1 - o[i]) / d[i]
    if (Math.min(a, b) > near) {
      near = Math.min(a, b)
      enter = i * 2 + (a > b ? 1 : 0)
    }
    if (Math.max(a, b) < far) {
      far = Math.max(a, b)
      exit = i * 2 + (a > b ? 0 : 1)
    }
    if (near > far) return null
  }
  const t = near > min ? near : far,
    side = near > min ? enter : exit
  if (!(t > min && t < max)) return null
  const x = o[0] + d[0] * t,
    y = o[1] + d[1] * t,
    z = o[2] + d[2] * t
  switch (side) {
    case 0:
      return { t, id: 6 + Number(z > 1 - y) }
    case 1:
      return { t, id: 2 + Number(z > y) }
    case 2:
      return { t, id: Number(z > x) }
    case 3:
      return { t, id: 4 + Number(z > 1 - x) }
    default:
      return { t, id: side + 4 + 2 * Number(y > x) }
  }
}

class Search {
  readonly query: Query
  placement: Placement | null = null
  face: Triangle | null = null
  constructor(
    readonly ray: Ray,
    max: number,
    min: number,
    readonly any: boolean,
    readonly cube: readonly Triangle[],
  ) {
    this.query = new Query(ray, max, min, any)
  }
  visit(box: Node): boolean {
    const q = this.query
    // All three slabs are hot. On an exactly parallel boundary 0 * Infinity
    // yields NaN, so the strict rejection below conservatively keeps the
    // node. Primitive tests still enforce the open ray interval.
    const o = q.origin,
      d = q.inverse
    const x0 = (box.lo[0] - o[0]) * d[0],
      x1 = (box.hi[0] - o[0]) * d[0]
    const y0 = (box.lo[1] - o[1]) * d[1],
      y1 = (box.hi[1] - o[1]) * d[1]
    const z0 = (box.lo[2] - o[2]) * d[2],
      z1 = (box.hi[2] - o[2]) * d[2]
    const near = Math.max(q.min, Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1))
    const far = Math.min(q.limit, Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1))
    if (near > far * (1 + 8 * Number.EPSILON)) return false
    if ('left' in box) {
      const reverse = q.inverse[box.axis] < 0
      return this.visit(reverse ? box.right : box.left) || this.visit(reverse ? box.left : box.right)
    }
    if ('triangles' in box) {
      const previous = q.face
      if (q.visit(box.triangles)) return true
      if (q.face !== previous) {
        this.face = q.face
        this.placement = null
      }
      return false
    }
    const ray = localRay(box, this.ray)
    let face: Triangle, t: number
    if (box.item.model === 'Block') {
      const hit = block(ray, q.min, q.limit)
      if (!hit) return false
      if (this.any) return true
      face = this.cube[hit.id]
      t = hit.t
    } else {
      if (this.any) return box.local.occluded(ray, q.limit, q.min)
      const hit = box.local.closest(ray, q.limit, q.min)
      if (!hit) return false
      face = hit.face
      t = hit.t
    }
    q.limit = t
    this.placement = box.item
    this.face = face
    return false
  }
}

export function stationIndex(station: IndexedStation): Intersector {
  const models = new Map(Object.values(station.library).map((scene) => [scene, bvh(scene.faces)]))
  const leaves: Leaf[] = station.scene.faces.map((face) => {
    const b = empty()
    for (const p of [face.a, face.b, face.c]) extend(b, p)
    return { ...b, triangles: pack([face]) }
  })
  for (const item of station.placements) {
    const mesh = station.library[item.model]
    const b = empty()
    for (const v of mesh.data.vertices) extend(b, transform(item, v))
    const axes = [item.u, item.v, item.w].map((v) => scale(v, 1 / dot(v, v)))
    leaves.push({ ...b, item, axes, local: models.get(mesh)! })
  }
  if (!leaves.length) return bvh([])
  const root = build(leaves)
  const cube = station.library.Block.faces
  return {
    closest(ray, tMax = Infinity, tMin = 0) {
      const search = new Search(ray, tMax, tMin, false, cube)
      search.visit(root)
      const { placement, face, query } = search
      if (!face) return null
      const t = query.limit
      if (placement?.model === 'Exchanger' && station.coating) {
        const albedo = coatingAt(station.coating, placement, face.id, at(ray, t))
        return { face: transformFace(placement, face), t, albedo }
      }
      return { face: placement ? transformFace(placement, face) : face, t }
    },
    occluded(ray, tMax, tMin = 0) {
      return new Search(ray, tMax, tMin, true, cube).visit(root)
    },
  }
}
