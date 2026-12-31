import { cuts, factors, times, vertex } from '../offline/geometry/displace'
import { buildTree, visit, type Tree } from '../offline/geometry/tree'
import { add, cross, normalize, normalizeQuaternion, rotate, scaleVector, subtract } from '../scene/math'
import type { Instance, Mesh, RenderWorld, Vec3 } from '../scene/types'

// Keep an index of small triangle ranges, not a second copy of every displaced vertex and face.
// A leaf box only prunes work. A surface or a barrier always requires a triangle intersection.
const stride = 16 * 3
type Geometry = { tree: Tree; roots: Uint32Array; blocks: Float32Array }
const geometries = new WeakMap<Mesh, Geometry>()
function geometry(mesh: Mesh) {
  const cached = geometries.get(mesh)
  if (cached) return cached
  const { indices, positions } = mesh
  const cut = cuts.get(mesh)
  const rest = cut?.positions ?? positions
  const original = (cut?.source.positions.length ?? positions.length) / 3
  // Use a fixed source vertex for a connected component. The representative depends on positions,
  // not on the order of the draw, the hit triangle or the order in which edges are visited.
  const roots = new Uint32Array(positions.length / 3)
  for (let i = 0; i < roots.length; i++) roots[i] = i
  function root(i: number) {
    while (roots[i] !== i) i = roots[i] = roots[roots[i]]
    return i
  }
  function join(a: number, b: number) {
    if (a === b) return a
    // refine() appends midpoints. A displaced midpoint must never become the
    // immutable root of a source component just because the cut got finer.
    if (a < original && b >= original) return (roots[b] = a)
    if (a >= original && b < original) return (roots[a] = b)
    for (let j = 0; j < 3; j++) {
      const d = rest[3 * a + j] - rest[3 * b + j]
      if (d) return d < 0 ? (roots[b] = a) : (roots[a] = b)
    }
    return (roots[b] = a)
  }
  const count = Math.ceil(indices.length / stride)
  const blocks = new Float32Array(6 * count)
  const tree = buildTree(count, (block, box, at) => {
    box.fill(Infinity, at, at + 3)
    box.fill(-Infinity, at + 3, at + 6)
    const end = Math.min(indices.length, (block + 1) * stride)
    for (let i = block * stride; i < end; i++) {
      const index = indices[i]
      if (i % 3 !== 0) join(root(indices[i - 1]), root(index))
      for (let k = 0; k < 3; k++) {
        const v = positions[index * 3 + k]
        box[at + k] = Math.min(box[at + k], v)
        box[at + 3 + k] = Math.max(box[at + 3 + k], v)
      }
    }
    for (let j = at; j < at + 6; j++) blocks[j] = box[j]
  })
  for (let i = 0; i < roots.length; i++) roots[i] = root(i)
  const result = { tree, roots, blocks }
  geometries.set(mesh, result)
  return result
}

// Tree leaves combine multiple ranges. Test each range's original bounds before the
// narrow phase. Segment extents avoid division and are conservative for slanted rays.
function overlaps(
  bounds: Float32Array | Float64Array,
  index: number,
  p: Vec3,
  d: Vec3,
  min: number,
  max: number,
) {
  for (let k = 0; k < 3; k++) {
    const lo = p[k] + d[k] * (d[k] < 0 ? max : min)
    const hi = p[k] + d[k] * (d[k] < 0 ? min : max)
    if (lo > bounds[index * 6 + k + 3] || hi < bounds[index * 6 + k]) return false
  }
  return true
}
type Intersection = { face: number; distance: number }
function model(instance: Instance, mesh: Mesh) {
  const { tree, roots, blocks } = geometry(mesh)
  const { positions: p, indices: t } = mesh
  const s = factors(instance)
  const q = normalizeQuaternion(instance.rotation ?? [0, 0, 0, 1])
  const inverse = [-q[0], -q[1], -q[2], q[3]] as const
  const scale: Vec3 = [1 / s[0], 1 / s[1], 1 / s[2]]
  const local = (d: Vec3) => times(rotate(inverse, d), scale)
  const relative = (v: Vec3) => rotate(q, times(v, s))
  const world = (v: Vec3) => add(instance.position, relative(v))
  const point = (i: number) => world(vertex(p, i))
  const component = (face: number) => roots[t[face * 3]]
  const cut = cuts.get(mesh)
  // Only address construction consumes rest data. Intersection, clearance and
  // normal tests below always use the actual rendered triangles.
  function original(face: number) {
    if (!cut) return
    const { source, parents } = cut
    const start = parents[face] * 3
    const root = component(face)
    if (!(start + 2 < source.indices.length && 3 * root + 2 < source.positions.length)) return
    const p0 = vertex(source.positions, source.indices[start])
    const p1 = vertex(source.positions, source.indices[start + 1])
    const p2 = vertex(source.positions, source.indices[start + 2])
    const axis = cross(relative(subtract(p1, p0)), relative(subtract(p2, p0)))
    if (!(Math.hypot(...axis) > 1e-12)) return
    const fixed = world(vertex(source.positions, root))
    const origin = [p0, p1, p2].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])[0]
    return { id: source.id, fixed, origin: world(origin), normal: normalize(axis) }
  }
  function normal(face: number) {
    const i = 3 * face,
      a = vertex(p, t[i])
    return normalize(
      cross(relative(subtract(vertex(p, t[i + 1]), a)), relative(subtract(vertex(p, t[i + 2]), a))),
    )
  }

  // Keep the inverse-transformed direction unnormalised, so t stays in world metres even for
  // non-uniform or mirrored instances. Use the same test for alignment and two-sided blockers.
  function cast(
    origin: Vec3,
    direction: Vec3,
    min: number,
    max: number,
    wanted?: number,
  ): Intersection | undefined {
    const o = local(subtract(origin, instance.position)),
      d = local(direction)
    const [dx, dy, dz] = d
    let face = -1
    const distance = visit(tree, o, d, min, max, (block, until) => {
      if (!overlaps(blocks, block, o, d, min, until)) return until
      const end = Math.min(t.length, (block + 1) * stride)
      for (let i = block * stride; i < end; i += 3) {
        if (wanted !== undefined && i !== wanted * 3) continue
        const a = t[i] * 3,
          b = t[i + 1] * 3,
          c = t[i + 2] * 3
        const bx = p[b] - p[a],
          by = p[b + 1] - p[a + 1],
          bz = p[b + 2] - p[a + 2]
        const cx = p[c] - p[a],
          cy = p[c + 1] - p[a + 1],
          cz = p[c + 2] - p[a + 2]
        const px = dy * cz - dz * cy,
          py = dz * cx - dx * cz,
          pz = dx * cy - dy * cx
        const det = px * bx + py * by + pz * bz
        if (!det) continue
        const x = o[0] - p[a],
          y = o[1] - p[a + 1],
          z = o[2] - p[a + 2]
        const u = (x * px + y * py + z * pz) / det
        if (u < -1e-9 || u > 1 + 1e-9) continue
        const qx = y * bz - z * by,
          qy = z * bx - x * bz,
          qz = x * by - y * bx
        const v = (dx * qx + dy * qy + dz * qz) / det
        if (v < -1e-9 || u + v > 1 + 1e-9) continue
        const hit = (cx * qx + cy * qy + cz * qz) / det
        if (hit < min || hit > until || (hit === until && face >= 0 && i >= face * 3)) continue
        until = hit
        face = i / 3
      }
      return until
    })
    if (face >= 0) return { face, distance }
  }
  function bounds(box: Float64Array, at: number) {
    box.fill(Infinity, at, at + 3)
    box.fill(-Infinity, at + 3, at + 6)
    const b = tree.nodes
    for (let i = 0; i < 8; i++) {
      const v = b.length
        ? world([b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]])
        : instance.position
      for (let k = 0; k < 3; k++) {
        box[at + k] = Math.min(box[at + k], v[k])
        box[at + 3 + k] = Math.max(box[at + 3 + k], v[k])
      }
    }
  }
  return { bounds, point, normal, cast, component, original, mesh, instance }
}

const scenes = new WeakMap<RenderWorld['instances'], ReturnType<typeof build>>()
function build(w: RenderWorld) {
  const meshes = new Map(w.meshes.map((m) => [m.id, m]))
  const models = w.instances.map((i) => model(i, meshes.get(i.mesh)!))
  const boxes = new Float64Array(models.length * 6)
  const tree = buildTree(models.length, (i, box, at) => {
    models[i].bounds(box, at)
    for (let j = at; j < at + 6; j++) boxes[j] = box[j]
  })
  function clearance(p: Vec3, n: Vec3, max: number) {
    return visit(tree, p, n, 1e-7, max, (index, until) =>
      overlaps(boxes, index, p, n, 1e-7, until)
        ? (models[index].cast(p, n, 1e-7, until)?.distance ?? until)
        : until,
    )
  }
  function visible(p: Vec3, q: Vec3) {
    const d = subtract(q, p)
    const length = Math.hypot(...d)
    return length > 1e-6 && clearance(p, scaleVector(d, 1 / length), length - 1e-6) >= length - 1e-6
  }
  return { models, clearance, visible, meshes: w.meshes }
}

/** Preflight the packed allocations before requesting a geometry index. Count one tree per
 * mesh, the instance tree, root and block tables, and the largest temporary build buffer. */
export function receiverIndexBytes(world: RenderWorld) {
  const tree = (n: number) => 8 * 8 * Math.max(1, 2 * Math.ceil(n / 3)) + 4 * n + 64 * 4
  const instances = world.instances.length
  let total = tree(instances) + instances * 6 * 8
  let scratch = instances
  for (const mesh of world.meshes) {
    const blocks = Math.ceil(mesh.indices.length / stride)
    total += tree(blocks) + (mesh.positions.length / 3) * 4 + blocks * 6 * 4
    scratch = Math.max(scratch, blocks)
  }
  return total + scratch * 6 * 8
}

/** The world contract replaces changed entries. Material-only edits can reuse both tree levels. */
export function receiverGeometry(w: RenderWorld) {
  const hit = scenes.get(w.instances)
  if (
    hit &&
    (hit.meshes === w.meshes ||
      (hit.meshes.length === w.meshes.length && hit.meshes.every((m, i) => m === w.meshes[i])))
  )
    return hit
  const scene = build(w)
  scenes.set(w.instances, scene)
  return scene
}
