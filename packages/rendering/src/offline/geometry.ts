/** Full-world ray geometry and rest-space tessellation for stills and previews.
 * @module
 */
import { add, cross, dot, normalize, normalizeQuaternion, rotate, subtract } from '../scene/math'
import { validateWorld, validateCamera } from '../scene/validate'
import { EngineFault, mergeMeshes } from '../engine'
import { partId } from '../virtual/gpu'
import { pageDirectory } from '../virtual/source'
import type { Instance, Mesh, Quaternion } from '../scene/types'
import { encodeGeometryPage, pageHash } from '../virtual/codec'
import { buildTree, visit, type Tree } from './geometry/tree'
import {
  cuts,
  factors,
  refine,
  reject,
  spacing,
  times,
  triangleBudget,
  vertex,
  type Cut,
} from './geometry/displace'
import type {
  Face,
  Geometry,
  GeometryOptions,
  Height,
  Hit,
  RenderWorld,
  Surface,
  UV,
  Vec3,
} from './types'

// The GPU normally picks a cut at submission. Reassemble a single full-detail
// mesh per asset before displacement, so a page boundary is never a wear edge.
function residentWorld(world: RenderWorld, limit: number): RenderWorld {
  const frame = world.virtualGeometry
  if (!frame) return world
  const rejectPage = (id: string): never =>
    reject(
      'geometry.page',
      ['geometry', 'pages', id],
      'Load and verify every required leaf page and its placement',
    )
  const pages = (() => {
    try {
      return pageDirectory(frame.meshes)
    } catch (error) {
      if (error instanceof EngineFault) return rejectPage(String(error.path.at(-1)))
      throw error
    }
  })()
  const residents = new Map(world.meshes.map((m) => [m.id, m]))
  const rows = new Map(world.instances.map((i) => [i.id, i]))
  const assets = new Map(frame.meshes.map((m) => [m.id, m]))
  const full = new Map<string, Mesh>()
  const resolved = new Map<string, Instance>()
  let count = 0
  for (const instance of frame.placements) {
    const mesh = assets.get(instance.mesh) ?? rejectPage(instance.mesh)
    const parts: { mesh: Mesh }[] = []
    let surface: string | undefined
    for (const p of mesh.pages) {
      if (p.children.length) continue
      const row = rows.get(partId(instance, p.id))
      if (!row || row.mesh !== p.id || (surface !== undefined && row.surface !== surface))
        return rejectPage(p.id)
      surface = row.surface
      count += p.triangles
      if (count > limit) triangleBudget()
      if (full.has(mesh.id)) continue
      const asset = residents.get(p.id) ?? rejectPage(p.id)
      const data = encodeGeometryPage(asset)
      if (
        data.byteLength !== p.bytes ||
        pageHash(data) !== p.hash ||
        asset.indices.length !== p.triangles * 3
      )
        rejectPage(p.id)
      parts.push({ mesh: asset })
    }
    if (!surface || !rows.has(instance.id)) return rejectPage(instance.id)
    resolved.set(instance.id, { ...instance, surface })
    if (!full.has(mesh.id))
      full.set(
        mesh.id,
        parts.length === 1 ? { ...parts[0].mesh, id: mesh.id } : mergeMeshes(mesh.id, parts),
      )
  }
  const instances = world.instances.flatMap((i) =>
    !pages.has(i.mesh) ? [i] : (resolved.get(i.id) ?? []),
  )
  const meshes = [...world.meshes.filter((m) => !pages.has(m.id)), ...full.values()]
  return { ...world, revision: world.revision + 1, meshes, instances, virtualGeometry: undefined }
}

/** Resolve the visible and offscreen mesh placements into a single immutable cut.
 * Use this same world in the raster preview to compare central rays. */
export function displaceWorld(source: RenderWorld, options: GeometryOptions = {}): RenderWorld {
  const limit = options.maxTriangles ?? 8_000_000
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 8_000_000) triangleBudget()
  const world = validateWorld(residentWorld(source, limit))
  for (const { camera, size } of options.views ?? []) {
    validateCamera(camera)
    if (!size.every((v) => Number.isSafeInteger(v) && v > 0))
      reject('geometry.view', ['geometry', 'views'], 'Expected a positive pixel size')
  }
  const meshes = new Map(world.meshes.map((m) => [m.id, m]))
  const groups = new Map<string, { mesh: Mesh; height: Height; rows: Instance[] }>()
  let count = 0
  for (const i of world.instances) {
    const mesh = meshes.get(i.mesh)!
    count += mesh.indices.length / 3
    if (count > limit) triangleBudget()
    const height = options.heights?.get(i.surface)
    if (!height) continue
    const src = cuts.get(mesh)?.source ?? mesh
    const key = 'displaced/' + src.id.length + '/' + src.id + '/' + i.surface
    const group = groups.get(key) ?? { mesh: src, height, rows: [] }
    group.rows.push(i)
    groups.set(key, group)
  }
  if (!groups.size) return world
  const replacements = new Map<Instance, string>()
  let changed = false
  for (const [id, { mesh, height, rows }] of groups) {
    const edge = spacing(mesh, rows, height, options.views)
    const prior = meshes.get(id)
    if (prior && !cuts.has(prior))
      reject('geometry.id', ['geometry', id], 'A generated mesh ID conflicts with a source mesh')
    for (const row of rows) count -= meshes.get(row.mesh)!.indices.length / 3
    const available = Math.floor((limit - count) / rows.length)
    const previous = prior && cuts.get(prior)
    const result =
      prior && previous?.height === height && previous.edge === edge
        ? prior
        : refine(mesh, id, height, edge, available)
    count += (result.indices.length / 3) * rows.length
    if (count > limit) triangleBudget()
    meshes.set(id, result)
    changed ||= prior !== result
    for (const row of rows) if (row.mesh !== id) replacements.set(row, id)
  }
  if (!changed && !replacements.size) return world
  const instances = world.instances.map((i) =>
    replacements.has(i) ? { ...i, mesh: replacements.get(i)! } : i,
  )
  return { ...world, instances, meshes: [...meshes.values()], revision: world.revision + 1 }
}

type Placement = {
  index: number
  mesh: Mesh
  cut?: Cut
  tree: Tree
  position: Vec3
  rotation: Quaternion
  inverse: Quaternion
  scale: Vec3
  reciprocal: Vec3
  sign: number
  surface: Surface
}
const worldPoint = (p: Placement, v: Vec3) => add(p.position, rotate(p.rotation, times(v, p.scale)))
const worldNormal = (p: Placement, v: Vec3) => normalize(rotate(p.rotation, times(v, p.reciprocal)))
const position = (p: Placement, i: number) => worldPoint(p, vertex(p.mesh.positions, i))
export function placement(index: number, i: Instance, mesh: Mesh, tree: Tree, surface: Surface): Placement {
  const scale = factors(i)
  const rotation = normalizeQuaternion(i.rotation ?? [0, 0, 0, 1])
  const [x, y, z, w] = rotation
  return {
    index,
    mesh,
    tree,
    cut: cuts.get(mesh),
    position: i.position,
    rotation,
    inverse: [-x, -y, -z, w],
    scale,
    reciprocal: [1 / scale[0], 1 / scale[1], 1 / scale[2]],
    sign: Math.sign(scale[0] * scale[1] * scale[2]),
    surface,
  }
}

export function meshTree(mesh: Mesh) {
  const { indices, positions: p } = mesh
  return buildTree(indices.length / 3, (i, box, at) => {
    const a = 3 * indices[3 * i],
      b = 3 * indices[3 * i + 1],
      c = 3 * indices[3 * i + 2]
    for (let k = 0; k < 3; k++) {
      box[at + k] = Math.min(p[a + k], p[b + k], p[c + k])
      box[at + k + 3] = Math.max(p[a + k], p[b + k], p[c + k])
    }
  })
}

export function instanceTree(placements: Placement[]) {
  return buildTree(placements.length, (i, box, at) => {
    const p = placements[i],
      bounds = p.tree.nodes
    for (let k = 0; k < 3; k++) {
      box[at + k] = Infinity
      box[at + k + 3] = -Infinity
    }
    for (let j = 0; j < 8; j++) {
      const v = worldPoint(p, [bounds[j & 1 ? 3 : 0], bounds[j & 2 ? 4 : 1], bounds[j & 4 ? 5 : 2]])
      for (let k = 0; k < 3; k++) {
        const delta = 4 * Number.EPSILON * Math.max(1, Math.abs(v[k]))
        box[at + k] = Math.min(box[at + k], v[k] - delta)
        box[at + k + 3] = Math.max(box[at + k + 3], v[k] + delta)
      }
    }
  })
}

function sourceWeights(cut: Cut, sourceTriangle: number, p: Vec3): Vec3 {
  const { positions, indices } = cut.source
  const a = vertex(positions, indices[3 * sourceTriangle])
  const x = subtract(vertex(positions, indices[3 * sourceTriangle + 1]), a)
  const y = subtract(vertex(positions, indices[3 * sourceTriangle + 2]), a)
  const s = subtract(p, a),
    n = cross(x, y)
  const det = dot(n, n)
  if (!det) return [1, 0, 0]
  const b = dot(cross(s, y), n) / det,
    c = dot(cross(x, s), n) / det
  return [1 - b - c, b, c]
}

function attributes(p: Placement, tri: number, u: number, v: number, t: number): Hit {
  const mesh = p.mesh,
    { indices, uvs } = mesh
  const i = indices[3 * tri],
    j = indices[3 * tri + 1],
    k = indices[3 * tri + 2]
  const w = 1 - u - v
  const mix = (a: Float32Array, width: number, m: number) =>
    w * a[i * width + m] + u * a[j * width + m] + v * a[k * width + m]
  const blend = (a: Float32Array): Vec3 => [mix(a, 3, 0), mix(a, 3, 1), mix(a, 3, 2)]
  const rest = blend(p.cut?.positions ?? mesh.positions)
  const restNormal = normalize(blend(p.cut?.normals ?? mesh.normals))
  const a = vertex(mesh.positions, i)
  const ab = subtract(vertex(mesh.positions, j), a),
    ac = subtract(vertex(mesh.positions, k), a)
  const geometric = worldNormal(p, cross(ab, ac))
  const ns = worldNormal(p, blend(mesh.normals))
  const normal: Vec3 = dot(geometric, ns) < 0 ? [-ns[0], -ns[1], -ns[2]] : ns
  const uv: UV = uvs ? [mix(uvs, 2, 0), mix(uvs, 2, 1)] : [0, 0]
  let uvPerM = 0
  let sign = p.sign
  if (uvs) {
    const x = times(ab, p.scale),
      y = times(ac, p.scale)
    const xx = dot(x, x),
      yy = dot(y, y),
      xy = dot(x, y),
      det = dot(cross(x, y), cross(x, y))
    const a = uvs[2 * j] - uvs[2 * i],
      b = uvs[2 * k] - uvs[2 * i],
      c = uvs[2 * j + 1] - uvs[2 * i + 1],
      d = uvs[2 * k + 1] - uvs[2 * i + 1]
    if (det > 0)
      uvPerM = Math.sqrt(
        Math.max(0, ((a * a + c * c) * yy + (b * b + d * d) * xx - 2 * (a * b + c * d) * xy) / det),
      )
    if (a * d - b * c < 0) sign = -sign
  }
  const sourceTriangle = p.cut?.parents[tri] ?? tri
  const barycentric: Vec3 = [w, u, v]
  return {
    t,
    instance: p.index,
    triangle: tri,
    surface: p.surface,
    position: worldPoint(p, blend(mesh.positions)),
    geometric,
    normal,
    uv,
    rest,
    restNormal,
    sourceTriangle,
    barycentric,
    sourceBarycentric: p.cut ? sourceWeights(p.cut, sourceTriangle, rest) : barycentric,
    tangentSign: mesh.tangents ? p.sign * Math.sign(mix(mesh.tangents, 4, 3)) : sign,
    uvPerM,
    edgeM: p.cut?.edgeDistance(rest) ?? Infinity,
  }
}

/** Build local mesh BVHs and one top-level placement BVH, including offscreen surfaces. */
export function prepareGeometry(source: RenderWorld, options: GeometryOptions = {}): Geometry {
  const world = displaceWorld(source, options)
  const meshes = new Map(world.meshes.map((m) => [m.id, m]))
  const surfaces = new Map(world.surfaces.map((s) => [s.id, s]))
  const trees = new Map<Mesh, Tree>()
  let triangles = 0
  const placements = world.instances.map((i, index) => {
    const m = meshes.get(i.mesh)!
    const tree = trees.get(m) ?? meshTree(m)
    trees.set(m, tree)
    triangles += m.indices.length / 3
    return placement(index, i, m, tree, surfaces.get(i.surface)!)
  })
  const top = instanceTree(placements)
  const face = (instance: number, triangle: number): Face => {
    const p = placements[instance],
      { indices } = p.mesh
    const a = position(p, indices[triangle * 3]),
      b = position(p, indices[triangle * 3 + 1]),
      c = position(p, indices[triangle * 3 + 2])
    const n = cross(subtract(b, a), subtract(c, a))
    const normal = normalize(times(n, [p.sign, p.sign, p.sign]))
    return {
      a,
      b,
      c,
      normal,
      area: Math.hypot(...n) / 2,
      instance,
      triangle,
      surface: p.surface,
      point: (u, v) => attributes(p, triangle, u, v, 0),
    }
  }
  function* faces(select: (s: Surface) => boolean) {
    for (const p of placements)
      if (select(p.surface)) {
        for (let i = 0; i < p.mesh.indices.length / 3; i++) {
          const f = face(p.index, i)
          if (f.area > 0) yield f
        }
      }
  }
  function intersect(o: Vec3, d: Vec3, min: number, max: number): Hit | null {
    let nearest: Placement | undefined
    let closest = max
    let id = 0,
      u = 0,
      v = 0
    visit(top, o, d, min, max, (index, until) => {
      const p = placements[index]
      const origin = times(rotate(p.inverse, subtract(o, p.position)), p.reciprocal)
      const dir = times(rotate(p.inverse, d), p.reciprocal)
      const { indices, positions } = p.mesh
      // Project along the ray's dominant component. Shared edges use the same
      // two products in reverse order, including on a non-uniformly scaled mesh.
      const ax = Math.abs(dir[0]),
        ay = Math.abs(dir[1]),
        az = Math.abs(dir[2])
      const z = ax > ay && ax > az ? 0 : ay > az ? 1 : 2
      const x = (z + 1) % 3,
        y = (z + 2) % 3
      const sx = dir[x] / dir[z],
        sy = dir[y] / dir[z]
      return visit(p.tree, origin, dir, min, until, (face, limit) => {
        const a = indices[3 * face] * 3,
          b = indices[3 * face + 1] * 3,
          c = indices[3 * face + 2] * 3
        const za = positions[a + z] - origin[z],
          zb = positions[b + z] - origin[z],
          zc = positions[c + z] - origin[z]
        const xa = positions[a + x] - origin[x] - sx * za,
          ya = positions[a + y] - origin[y] - sy * za
        const xb = positions[b + x] - origin[x] - sx * zb,
          yb = positions[b + y] - origin[y] - sy * zb
        const xc = positions[c + x] - origin[x] - sx * zc,
          yc = positions[c + y] - origin[y] - sy * zc
        const A = xb * yc - yb * xc,
          B = xc * ya - yc * xa,
          C = xa * yb - ya * xb
        if ((A < 0 || B < 0 || C < 0) && (A > 0 || B > 0 || C > 0)) return limit
        const det = A + B + C
        if (!det) return limit
        const distance = (A * za + B * zb + C * zc) / (dir[z] * det)
        if (!(distance >= min && distance < limit)) return limit
        // Coplanar faces can be reached through different transforms. Keep
        // the first authored instance within the intersection roundoff bound.
        const pad = 128 * Number.EPSILON * Math.max(1, Math.abs(distance))
        if (
          nearest &&
          distance >= closest - pad &&
          (nearest.index < index || (nearest.index === index && id <= face))
        )
          return limit
        nearest = p
        closest = distance
        id = face
        u = B / det
        v = C / det
        return Math.min(max, distance + pad)
      })
    })
    return nearest ? attributes(nearest, id, u, v, closest) : null
  }
  return { world, triangles, intersect, face, faces }
}
