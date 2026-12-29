import * as T from 'three/webgpu'
import type { ScreenPoint } from './workspace'

export type Surface = Readonly<{ id: string; label: string }>
export type SurfaceCamera = T.PerspectiveCamera | T.OrthographicCamera
export type RegisterSurfaces = (mesh: T.Mesh, targets: readonly Surface[]) => void
export type SurfaceAnchor = Surface &
  Readonly<{
    triangle: number
    local: readonly number[]
    /** Evidence at capture time. Resolve local against the current instance to place the pin. */
    world: readonly number[]
  }>

type Part = Surface & { mesh: T.Mesh; index: number }
function transform({ mesh, index }: Part, matrix: T.Matrix4) {
  if (mesh instanceof T.InstancedMesh) {
    mesh.getMatrixAt(index, matrix)
    return matrix.premultiply(mesh.matrixWorld)
  }
  return matrix.copy(mesh.matrixWorld)
}

function visible(mesh: T.Mesh) {
  for (let node: T.Object3D | null = mesh; node; node = node.parent) if (!node.visible) return false
  return true
}

// The split leaves use a generated RGBA mask. A ray through a hole continues to the next surface.
function opaque(hit: T.Intersection, mesh: T.Mesh) {
  const material = Array.isArray(mesh.material)
    ? mesh.material[hit.face?.materialIndex ?? 0]
    : mesh.material
  if (!material?.visible) return false
  if (!material.alphaTest || !hit.uv || !('map' in material) || !(material.map instanceof T.DataTexture))
    return true
  const { data, width, height } = material.map.image
  if (!(data instanceof Uint8Array) || data.length !== width * height * 4) return true
  const uv = material.map.transformUv(hit.uv.clone())
  const x = Math.min(width - 1, Math.floor(uv.x * width))
  const y = Math.min(height - 1, Math.floor(uv.y * height))
  return data[4 * (y * width + x) + 3] >= material.alphaTest * 255
}

type Query = {
  ray: T.Raycaster
  any: boolean
  scratch: T.Intersection[]
  hit?: T.Intersection
}
type Cast = (query: Query) => boolean

// The depth pass can stop at the first opaque triangle. Picking still needs the
// nearest one; retain the original draw/instance order for coplanar hits.
function probe(q: Query, proxy: T.Mesh, mesh: T.Mesh, index?: number) {
  q.scratch.length = 0
  proxy.raycast(q.ray, q.scratch)
  for (const hit of q.scratch) {
    const previous = q.hit
    if (
      previous &&
      (previous.distance < hit.distance ||
        (previous.distance === hit.distance &&
          (previous.object !== mesh || (previous.instanceId ?? 0) <= (index ?? 0))))
    )
      continue
    if (!opaque(hit, mesh)) continue
    hit.object = mesh
    if (index !== undefined) hit.instanceId = index
    q.hit = hit
    if (q.any) return true
  }
  return false
}

type Leaf = { box: T.Box3; index: number }
type Bounds = Leaf | { box: T.Box3; left: Bounds; right: Bounds }

// Partition by the longest axis, keeping the authored instance index in the leaf.
// No ordering in the placement buffer is required, even for interleaved species.
function partition(leaves: Leaf[], lo: number, hi: number): Bounds {
  if (hi - lo === 1) return leaves[lo]
  const box = new T.Box3()
  for (let i = lo; i < hi; i++) box.union(leaves[i].box)
  const { min, max } = box
  let axis: 'x' | 'y' | 'z' = max.x - min.x > max.y - min.y ? 'x' : 'y'
  if (max.z - min.z > max[axis] - min[axis]) axis = 'z'
  const split = min[axis] + max[axis]
  let middle = lo
  for (let i = lo; i < hi; i++) {
    const leaf = leaves[i]
    if (leaf.box.min[axis] + leaf.box.max[axis] < split) {
      leaves[i] = leaves[middle]
      leaves[middle++] = leaf
    }
  }
  // Identical or very uneven spans still have a bounded recursion depth.
  if (Math.min(middle - lo, hi - middle) < (hi - lo) / 16) middle = (lo + hi) >>> 1
  return { box, left: partition(leaves, lo, middle), right: partition(leaves, middle, hi) }
}

// Keep the direction unnormalised after transforming it into batch space:
// slab entry and exit must still use the camera ray's world-distance units.
function entry(local: T.Ray, box: T.Box3, near: number, far: number) {
  for (let i = 0; i < 3; i++) {
    const o = local.origin.getComponent(i),
      d = local.direction.getComponent(i)
    const a = box.min.getComponent(i) - o,
      b = box.max.getComponent(i) - o
    if (d === 0) {
      if (a > 0 || b < 0) return Infinity
    } else {
      near = Math.max(near, (d > 0 ? a : b) / d)
      far = Math.min(far, (d > 0 ? b : a) / d)
      if (near > far) return Infinity
    }
  }
  return near
}

function batchRaycast(mesh: T.InstancedMesh, parts: Part[]): Cast {
  const matrix = new T.Matrix4(),
    linear = new T.Matrix3(),
    local = new T.Ray()
  const proxy = new T.Mesh(mesh.geometry, mesh.material)
  let root: Bounds | undefined
  let buffer = mesh.instanceMatrix,
    version = -1,
    count = -1
  let positions = mesh.geometry.getAttribute('position'),
    vertices = -1
  function visit(q: Query, node: Bounds, at: number): boolean {
    if (at === Infinity || (q.hit && at > q.hit.distance)) return false
    if ('index' in node) {
      transform(parts[node.index], proxy.matrixWorld)
      return probe(q, proxy, mesh, node.index)
    }
    const { left, right } = node,
      { near, far } = q.ray
    const limit = q.hit?.distance ?? far
    const a = entry(local, left.box, near, limit),
      b = entry(local, right.box, near, limit)
    return a <= b ? visit(q, left, a) || visit(q, right, b) : visit(q, right, b) || visit(q, left, a)
  }
  return (q) => {
    const size = Math.min(mesh.count, parts.length)
    if (!size) return false
    const position = mesh.geometry.getAttribute('position')
    const revision =
      position instanceof T.InterleavedBufferAttribute ? position.data.version : position?.version
    if (mesh.geometry !== proxy.geometry || positions !== position || vertices !== revision) {
      proxy.geometry = mesh.geometry
      positions = position
      vertices = revision
      mesh.geometry.computeBoundingBox()
      mesh.geometry.computeBoundingSphere()
      root = undefined
    }
    // Only changes to a batch's own data rebuild its tree. A moving parent or
    // camera only changes the inverse transform below.
    if (!root || buffer !== mesh.instanceMatrix || version !== buffer.version || count !== size) {
      buffer = mesh.instanceMatrix
      version = buffer.version
      count = size
      const leaves: Leaf[] = []
      for (let i = 0; i < count; i++) {
        mesh.getMatrixAt(i, matrix)
        leaves.push({ box: mesh.geometry.boundingBox!.clone().applyMatrix4(matrix), index: i })
      }
      root = partition(leaves, 0, count)
    }
    proxy.material = mesh.material
    matrix.copy(mesh.matrixWorld).invert()
    local.origin.copy(q.ray.ray.origin).applyMatrix4(matrix)
    local.direction.copy(q.ray.ray.direction).applyMatrix3(linear.setFromMatrix4(matrix))
    return visit(q, root, entry(local, root.box, q.ray.near, q.hit?.distance ?? q.ray.far))
  }
}

/** Mesh and GPU instance numbers only live in this view. Notes store stable authored IDs. */
export function surfaceIndex() {
  const parts = new Map<string, Part>()
  const batches = new Map<
    T.Mesh,
    {
      members: Part[]
      cast: Cast
    }
  >()
  const register: RegisterSurfaces = (mesh, targets) => {
    const count = mesh instanceof T.InstancedMesh ? mesh.count : 1
    if (targets.length !== count || batches.has(mesh)) throw Error('surface.batch')
    const members = targets.map(({ id, label }, index) => ({ id, label, mesh, index }))
    const unique = new Set(targets.map((t) => t.id))
    if (unique.size !== count || targets.some((t) => !t.id || parts.has(t.id)))
      throw Error('surface.identity')
    for (const part of members) parts.set(part.id, part)
    const cast: Cast =
      mesh instanceof T.InstancedMesh ? batchRaycast(mesh, members) : (q) => probe(q, mesh, mesh)
    batches.set(mesh, { members, cast })
  }
  function closest(ray: T.Raycaster, any = false) {
    if (ray.far < ray.near) return
    const query: Query = { ray, any, scratch: [] }
    for (const [mesh, batch] of batches)
      if (visible(mesh) && ray.layers.test(mesh.layers) && batch.cast(query)) break
    return query.hit
  }
  function pick(ray: T.Raycaster): SurfaceAnchor | undefined {
    const hit = closest(ray)
    if (!hit || hit.faceIndex == null) return
    const part = batches.get(hit.object as T.Mesh)?.members[hit.instanceId ?? 0]
    if (!part) return
    const inverse = transform(part, new T.Matrix4()).invert()
    return {
      id: part.id,
      label: part.label,
      triangle: hit.faceIndex,
      local: hit.point.clone().applyMatrix4(inverse).toArray(),
      world: hit.point.toArray(),
    }
  }
  function resolve(anchor: SurfaceAnchor): readonly number[] | undefined {
    const part = parts.get(anchor.id)
    if (!part || !visible(part.mesh)) return
    const { geometry, material } = part.mesh
    if (Array.isArray(material)) {
      const offset = anchor.triangle * 3
      const group = geometry.groups.find((g) => g.start <= offset && offset < g.start + g.count)
      if (!group || !material[group.materialIndex ?? 0]?.visible) return
    } else if (!material.visible) return
    if (part.mesh instanceof T.InstancedMesh && part.index >= part.mesh.count) return
    return new T.Vector3()
      .fromArray(anchor.local)
      .applyMatrix4(transform(part, new T.Matrix4()))
      .toArray()
  }
  function project(camera: SurfaceCamera, anchor: SurfaceAnchor): ScreenPoint | undefined {
    const part = parts.get(anchor.id)
    if (!part || !camera.layers.test(part.mesh.layers)) return
    const point = resolve(anchor)
    if (point) return projectWorld(camera, point)
  }
  function projectWorld(camera: SurfaceCamera, point: readonly number[]): ScreenPoint | undefined {
    if (point.length !== 3 || !point.every(Number.isFinite)) return
    const world = new T.Vector3().fromArray(point)
    const view = world.clone().applyMatrix4(camera.matrixWorldInverse)
    if (-view.z < camera.near || -view.z > camera.far) return
    const ndc = view.clone().applyMatrix4(camera.projectionMatrix)
    if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return
    // Test the actual point, not the rounded pixel centre. Stop just before the surface itself.
    const ray = new T.Raycaster()
    ray.setFromCamera(new T.Vector2(ndc.x, ndc.y), camera)
    ray.layers.mask = camera.layers.mask
    const orthographic = camera instanceof T.OrthographicCamera
    const distance = orthographic ? -view.z : world.distanceTo(ray.ray.origin)
    ray.near = orthographic ? camera.near : (camera.near * distance) / -view.z
    ray.far = distance - 0.0001
    if (closest(ray, true)) return
    return [(ndc.x + 1) / 2, (1 - ndc.y) / 2]
  }
  return {
    register,
    pick,
    resolve,
    projectWorld,
    project,
    clear() {
      parts.clear()
      batches.clear()
    },
  }
}
