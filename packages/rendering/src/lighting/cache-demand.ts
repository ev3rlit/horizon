import { fail } from '../ir/fault'
import { add, compose, rotate, scaleVector, normalize, dot, subtract } from '../scene/math'
import type { ViewCamera, RenderWorld, Vec3, Mesh } from '../scene/types'
import { buildTree, visit, type Tree } from '../offline/geometry/tree'
import { cellKey } from './cache'

type Box = { low: number[]; high: number[] }
type Bounds = { boxes: readonly Box[]; tree: Tree }
const geometry = new WeakMap<Mesh, Box>()
const visibleBounds = new WeakMap<
  RenderWorld['instances'],
  Pick<RenderWorld, 'meshes' | 'surfaces'> & { bounds: Bounds }
>()

// The draw meshes are immutable. Read their packed vertex coordinates once, never triangle indices.
function localBox(mesh: Mesh) {
  const known = geometry.get(mesh)
  if (known) return known
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity]
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      low[k] = Math.min(low[k], p[i + k])
      high[k] = Math.max(high[k], p[i + k])
    }
  }
  const box = { low, high }
  geometry.set(mesh, box)
  return box
}

// Transform all three local intervals independently. The sign of a scale is significant.
function boxesOf(world: RenderWorld) {
  const known = visibleBounds.get(world.instances)
  if (known?.meshes === world.meshes && known.surfaces === world.surfaces) return known.bounds
  const meshes = new Map(world.meshes.map((m) => [m.id, m]))
  const surfaces = new Map(world.surfaces.map((s) => [s.id, s]))
  const boxes: Box[] = []
  for (const instance of world.instances) {
    const surface = surfaces.get(instance.surface)
    if (
      surface &&
      surface.alphaCutoff !== undefined &&
      (surface.baseColor?.[3] ?? 1) < surface.alphaCutoff
    )
      continue
    const mesh = meshes.get(instance.mesh)
    if (!mesh?.positions.length) continue
    const local = localBox(mesh)
    const s = instance.scale
    const matrix = compose(instance.position, instance.rotation, typeof s === 'number' ? [s, s, s] : s)
    const low = [...instance.position],
      high = [...instance.position]
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        const a = matrix[4 * j + i] * local.low[j],
          b = matrix[4 * j + i] * local.high[j]
        low[i] += Math.min(a, b)
        high[i] += Math.max(a, b)
      }
    boxes.push({ low, high })
  }
  // The existing packed tree shuffles indices, never instances. Lights and time do
  // not invalidate it; a new cut, transform stream or alpha table does.
  const tree = buildTree(boxes.length, (index, dst, at) => {
    dst.set(boxes[index].low, at)
    dst.set(boxes[index].high, at + 3)
  })
  const bounds = { boxes, tree }
  visibleBounds.set(world.instances, { meshes: world.meshes, surfaces: world.surfaces, bounds })
  return bounds
}

// A demand hint only. Real occlusion and distances are established by the capture, not by boxes.
function firstDepth({ boxes, tree }: Bounds, origin: Vec3, direction: Vec3, near: number, far: number) {
  // Use the same treatment of nearly parallel directions for both the tree and the exact slab test.
  const ray: Vec3 = [
    Math.abs(direction[0]) < 1e-12 ? 0 : direction[0],
    Math.abs(direction[1]) < 1e-12 ? 0 : direction[1],
    Math.abs(direction[2]) < 1e-12 ? 0 : direction[2],
  ]
  const best = visit(tree, origin, ray, near, far, (index, until) => {
    const { low, high } = boxes[index]
    let enter = -Infinity,
      leave = until
    for (let i = 0; i < 3; i++) {
      if (ray[i] === 0) {
        if (origin[i] < low[i] || origin[i] > high[i]) return until
        continue
      }
      const a = (low[i] - origin[i]) / ray[i],
        b = (high[i] - origin[i]) / ray[i]
      enter = Math.max(enter, Math.min(a, b))
      leave = Math.min(leave, Math.max(a, b))
      if (enter > leave) return until
    }
    // A parent may enclose the eye even when a child's front face is visible.
    return enter >= near ? enter : until
  })
  return best < far ? best : undefined
}

/** Recovers the absolute world centre of a level:x:y:z address. */
export function cellCenter(key: string, spacingM: number): Vec3 {
  const parts = key.split(':').map(Number)
  const size = spacingM * 2 ** parts[0]
  if (
    parts.length !== 4 ||
    !parts.every(Number.isSafeInteger) ||
    parts[0] < 0 ||
    !(size > 0) ||
    !Number.isFinite(size) ||
    parts.join(':') !== key
  )
    fail('lighting.cell', ['lighting', 'volume'], 'Expected a canonical cell address and valid spacing.')
  return [(parts[1] + 0.5) * size, (parts[2] + 0.5) * size, (parts[3] + 0.5) * size]
}

/** Computes ordered interpolation neighbours for visible surfaces without a depth readback. */
export function demand(
  camera: ViewCamera,
  world: RenderWorld,
  spacingM: number,
  levels: number,
  limit: number,
  aspect = 1,
): string[] {
  if (
    !Number.isInteger(levels) ||
    levels < 1 ||
    levels > 3 ||
    !Number.isSafeInteger(limit) ||
    limit < 0 ||
    !(aspect > 0) ||
    !Number.isFinite(aspect)
  )
    fail(
      'lighting.volume',
      ['lighting', 'volume'],
      'Expected one to three levels, a cell limit and a positive aspect.',
    )
  if (!limit) return []
  cellKey(camera.position, levels - 1, spacingM)
  const ortho = camera.projection === 'orthographic'
  const span = ortho ? camera.height / 2 : Math.tan(camera.fov / 2)
  const far = ortho ? camera.far : Infinity
  const boxes = boxesOf(world)
  const keys = new Set<string>()
  const points: { hit: Vec3; ray: Vec3 }[] = []
  // Rays in concentric rings, centre first. Their unnormalised Z is -1 in view space.
  for (const r of [0, 1, 2]) {
    for (const x of [0, -1, 1, -2, 2])
      for (const y of [0, -1, 1, -2, 2]) {
        if (Math.max(Math.abs(x), Math.abs(y)) !== r) continue
        const offset: Vec3 = [x * 0.425 * aspect * span, y * 0.425 * span, 0]
        const origin = ortho ? add(camera.position, rotate(camera.rotation, offset)) : camera.position
        const ray = rotate(camera.rotation, ortho ? [0, 0, -1] : [offset[0], offset[1], -1])
        const d = firstDepth(boxes, origin, ray, camera.near, far)
        if (d !== undefined) points.push({ hit: add(origin, scaleVector(ray, d)), ray: normalize(ray) })
      }
  }
  // Interleave levels with visible surfaces for small pools. Start on the lit side of a hit.
  for (const half of [0, 4])
    for (let step = 0; step < points.length + levels - 1; step++) {
      for (let level = 0; level < levels; level++) {
        const p = points[step - levels + 1 + level]
        if (!p) continue
        const size = spacingM * 2 ** level
        const base = p.hit.map((v) => Math.floor(v / size - 0.5))
        const nearby = []
        for (let mask = 0; mask < 8; mask++) {
          const indices = base.map((v, i) => v + ((mask >> i) & 1))
          const center: Vec3 = [
            (indices[0] + 0.5) * size,
            (indices[1] + 0.5) * size,
            (indices[2] + 0.5) * size,
          ]
          const offset = subtract(center, p.hit)
          const distance = dot(offset, offset) + Math.max(0, dot(offset, p.ray)) * size
          nearby.push({ key: [level, ...indices].join(':'), distance })
        }
        for (const row of nearby.sort((a, b) => a.distance - b.distance).slice(half, half + 4)) {
          keys.add(row.key)
          if (keys.size === limit) return [...keys]
        }
      }
    }
  return [...keys]
}
