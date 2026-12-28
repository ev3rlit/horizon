import { Box3, Matrix4, Quaternion, Ray, Vector3 } from 'three'
import type { Instance, Mesh, RenderWorld, Vec3 } from '@everlight/rendering/host'
import type { makeRig } from './rig'

type Origin = ReturnType<typeof makeRig>['origin']
type HitOptions = { near?: number; far?: number; origin?: Origin }
export type WorldHit = {
  id: string
  mesh: string
  triangle: number
  position: Vec3
  distance: number
  tags?: readonly string[]
  source?: ReturnType<Origin>
}

// RenderWorld requires replacement by identity. Cache only immutable prototype data. The
// instance list, transforms, and TALUS source mapping always come from the confirmed frame.
const tables = new WeakMap<RenderWorld['meshes'], Map<string, Mesh>>()
const bounds = new WeakMap<Mesh, Box3>()

/** Intersect the full-resolution rigid meshes of a confirmed frame, in world metres.
 * As in the modeling viewer, dispatch this only on selection. The host checks terrain
 * occlusion separately because height fields are not instances in RenderWorld. */
export function hitWorld(
  world: RenderWorld,
  from: Vec3,
  direction: Vec3,
  { near = 0, far = Infinity, origin }: HitOptions = {},
): WorldHit | undefined {
  if (
    !from.every(Number.isFinite) ||
    !direction.every(Number.isFinite) ||
    !Number.isFinite(near) ||
    near < 0 ||
    !(far >= near)
  )
    return
  const ray = new Ray(new Vector3(...from), new Vector3(...direction).normalize())
  if (!ray.direction.lengthSq()) return
  let table = tables.get(world.meshes)
  if (!table) {
    table = new Map(world.meshes.map((m) => [m.id, m]))
    tables.set(world.meshes, table)
  }
  const local = new Ray(),
    model = new Matrix4(),
    inverse = new Matrix4()
  const scale = new Vector3(),
    turn = new Quaternion(),
    translation = new Vector3()
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    point = new Vector3()
  let hit: Instance | undefined,
    triangle = -1,
    distance = far
  for (const instance of world.instances) {
    const mesh = table.get(instance.mesh)
    if (!mesh || !mesh.indices.length) continue
    const size = instance.scale ?? 1
    if (typeof size === 'number') scale.setScalar(size)
    else scale.fromArray(size)
    if (!scale.x || !scale.y || !scale.z) continue
    if (instance.rotation) turn.fromArray(instance.rotation).normalize()
    else turn.identity()
    model.compose(translation.fromArray(instance.position), turn, scale)
    local.copy(ray).applyMatrix4(inverse.copy(model).invert())
    let box = bounds.get(mesh)
    if (!box) {
      box = new Box3().setFromArray(mesh.positions)
      bounds.set(mesh, box)
    }
    if (!local.intersectsBox(box)) continue
    const { positions, indices } = mesh
    for (let i = 0; i + 2 < indices.length; i += 3) {
      if (
        !local.intersectTriangle(
          a.fromArray(positions, 3 * indices[i]),
          b.fromArray(positions, 3 * indices[i + 1]),
          c.fromArray(positions, 3 * indices[i + 2]),
          false,
          point,
        )
      )
        continue
      // Ray.applyMatrix4 normalizes the local direction. Under non-uniform or mirrored
      // scale, only a comparison in world space preserves nearest-hit ordering.
      const d = point.applyMatrix4(model).distanceTo(ray.origin)
      if (!(d >= near && d <= distance) || (hit && d === distance)) continue
      hit = instance
      triangle = i / 3
      distance = d
    }
  }
  if (!hit) return
  const source = origin?.(hit.id, triangle)
  return {
    id: hit.id,
    mesh: hit.mesh,
    triangle,
    distance,
    position: ray.at(distance, point).toArray(),
    ...(hit.tags && { tags: [...hit.tags] }),
    ...(source && { source }),
  }
}
