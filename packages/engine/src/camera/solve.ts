import { ok, fail, type Result } from '../cinematic/result.js'
import {
  add,
  sub,
  mul,
  lerp,
  length,
  lookAt,
  rotate,
  world,
  isVec,
  validPose,
  viewHeight,
  project,
  type Pose,
  type Vec3,
} from './space.js'

export type Box = Readonly<{
  min: Vec3
  max: Vec3
  next?: { min: Vec3; max: Vec3 }
  id?: string
  transparent?: boolean
}>
/** Height samples cover a regular XZ grid in row-major order. Missing tiles are unknown space. */
export type HeightField = Readonly<{
  origin: readonly [number, number]
  size: number
  columns: number
  rows: number
  heights: readonly (number | null)[]
}>
export type Space = Readonly<{
  boxes: readonly Box[]
  bounds?: Box
  field?: HeightField
  stale?: boolean
  errorM?: number
  generation?: number
}>
export type SolveOptions = Readonly<{
  aspect: number
  clearanceM?: number
  previous?: Pose
  previousDisplay?: Pose
  shake?: Vec3
  fallback?: boolean
  subject?: string
  subtitles?: boolean
  points?: readonly Vec3[]
  size?: number
}>
export type Solution = Readonly<{
  base: Pose
  display: Pose
  shakeScale: number
  candidate: number
  residual: readonly number[]
  unresolved: readonly string[]
}>
const validBox = (b: Box) => !!b && isVec(b.min) && isVec(b.max) && b.min.every((v, i) => v <= b.max[i])
const swept = (b: Box): Box =>
  b.next
    ? {
        min: b.min.map((v, i) => Math.min(v, b.next!.min[i])) as unknown as Vec3,
        max: b.max.map((v, i) => Math.max(v, b.next!.max[i])) as unknown as Vec3,
      }
    : b
const inside = (p: Vec3, b: Box, r: number) => p.every((v, i) => v >= b.min[i] + r && v <= b.max[i] - r)

/** Slab intersection for a continuous segment and a moving box's swept enclosure. */
export function intersects(a: Vec3, b: Vec3, box: Box, radius = 0): boolean {
  const { min, max } = swept(box)
  let enter = 0,
    leave = 1
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i],
      l = min[i] - radius - a[i],
      r = max[i] + radius - a[i]
    if (d === 0) {
      if (l > 0 || r < 0) return false
      continue
    }
    enter = Math.max(enter, Math.min(l / d, r / d))
    leave = Math.min(leave, Math.max(l / d, r / d))
    if (enter > leave) return false
  }
  return true
}

// Every crossed cell contributes an upper bound; endpoints alone miss a narrow ridge.
function heightTest(a: Vec3, b: Vec3, field: HeightField, r: number) {
  const { columns, rows, size, origin, heights } = field
  if (!(
    size > 0 &&
    Number.isFinite(size) &&
    Number.isSafeInteger(columns) &&
    Number.isSafeInteger(rows) &&
    columns >= 2 &&
    rows >= 2 &&
    Array.isArray(heights) &&
    heights.length === columns * rows &&
    Array.isArray(origin) &&
    origin.length === 2 &&
    origin.every(Number.isFinite)
  ))
    return 'unknownSpace'
  const x0 = Math.floor((Math.min(a[0], b[0]) - r - origin[0]) / size),
    x1 = Math.floor((Math.max(a[0], b[0]) + r - origin[0]) / size)
  const z0 = Math.floor((Math.min(a[2], b[2]) - r - origin[1]) / size),
    z1 = Math.floor((Math.max(a[2], b[2]) + r - origin[1]) / size)
  if (x0 < 0 || z0 < 0 || x1 >= columns - 1 || z1 >= rows - 1) return 'unknownSpace'
  for (let z = z0; z <= z1; z++)
    for (let x = x0; x <= x1; x++) {
      const i = z * columns + x,
        px = origin[0] + x * size,
        pz = origin[1] + z * size
      const h = [heights[i], heights[i + 1], heights[i + columns], heights[i + columns + 1]]
      const missing = h.some((v) => !Number.isFinite(v))
      if (
        intersects(
          a,
          b,
          {
            min: [px, -Infinity, pz],
            max: [px + size, missing ? Infinity : Math.max(...(h as number[])), pz + size],
          },
          r,
        )
      )
        return missing ? 'unknownSpace' : 'occluded'
    }
}

function check(a: Vec3, b: Vec3, space: Space, r: number, subject?: string, sight = false) {
  if (space.bounds && (!inside(a, space.bounds, r) || !inside(b, space.bounds, r))) return 'unknownSpace'
  for (const box of space.boxes) {
    if ((subject !== undefined && subject === box.id) || (sight && box.transparent)) continue
    if (intersects(a, b, box, r)) return 'occluded'
  }
  if (space.field) return heightTest(a, b, space.field, r)
}

function radius(pose: Pose, aspect: number) {
  const size = viewHeight(pose.lens, pose.lens.nearM) / 2
  return Math.hypot(pose.lens.nearM, size, size * aspect)
}

function inspect(pose: Pose, target: Vec3, space: Space, options: SolveOptions) {
  const { aspect, previous, subject } = options
  const margin = (options.clearanceM ?? 0.2) + (space.errorM ?? 0)
  const from = previous?.position ?? pose.position
  // The sphere encloses all four near-plane corners even during rotation.
  const extent = Math.max(radius(pose, aspect), previous ? radius(previous, aspect) : 0)
  const travel = check(from, pose.position, space, margin + extent, subject)
  if (travel) return travel
  for (const point of [target, ...(options.points ?? [])]) {
    const sight = check(pose.position, point, space, space.errorM ?? 0, subject, true)
    if (sight) return sight
    const pos = project(pose, point, aspect, 1)
    if (!pos.ok || !pos.value.visible) return 'occluded'
  }
}

function residual(pose: Pose, target: Vec3, options: SolveOptions) {
  const { aspect } = options
  let edge = 0,
    min = Infinity,
    max = -Infinity
  for (const p of [target, ...(options.points ?? [])]) {
    const projected = project(pose, p, aspect, 1)
    if (!projected.ok) continue
    const { x, y } = projected.value
    min = Math.min(min, y)
    max = Math.max(max, y)
    edge = Math.max(
      edge,
      0.05 - x / aspect,
      x / aspect - 0.95,
      0.05 - y,
      y - (options.subtitles ? 0.85 : 0.95),
    )
  }
  const centre = project(pose, target, aspect, 1)
  const aim = centre.ok ? Math.hypot(centre.value.x / aspect - 0.5, centre.value.y - 0.5) : Infinity
  return [
    edge,
    aim,
    options.size === undefined ? 0 : Math.abs(max - min - options.size),
    options.previous ? length(sub(pose.position, options.previous.position)) : 0,
  ]
}

function candidates(pose: Pose, target: Vec3, options: SolveOptions) {
  const all = [pose]
  if (options.fallback === false) return all
  const original = pose.position
  const distance = length(sub(target, original))
  const jump = Math.max(distance * 0.25, 2 * (options.clearanceM ?? 0.2))
  const alternatives = [
    ...[0.75, 0.5, 0.25].map((t) => lerp(target, original, t)),
    world(pose, [-jump, 0, 0]),
    world(pose, [jump, 0, 0]),
    world(pose, [0, jump, 0]),
  ]
  for (const position of alternatives) {
    const rotation = lookAt(position, target, rotate(pose.rotation, [0, 1, 0]))
    if (rotation.ok) all.push({ ...pose, position, rotation: rotation.value })
  }
  if (options.previous && pose.lens.kind === options.previous.lens.kind) all.push(options.previous)
  return all
}

/** Validate the full motion and sight envelope, including post-blend shake. No input is mutated. */
export function solve(
  pose: Pose,
  target: Vec3,
  space: Space | undefined,
  options: SolveOptions,
): Result<Solution> {
  if (
    !space ||
    space.stale ||
    !Array.isArray(space.boxes) ||
    space.boxes.some((b) => !validBox(b) || (b.next && !validBox(b.next))) ||
    (space.bounds && !validBox(space.bounds)) ||
    !Number.isFinite(space.errorM ?? 0) ||
    (space.errorM ?? 0) < 0
  )
    return fail('unknownSpace', ['space'])
  if (
    !validPose(pose) ||
    !isVec(target) ||
    !(options.aspect > 0 && Number.isFinite(options.aspect)) ||
    !Number.isFinite(options.clearanceM ?? 0) ||
    (options.clearanceM ?? 0) < 0 ||
    (options.previous && !validPose(options.previous)) ||
    (options.previousDisplay && !validPose(options.previousDisplay)) ||
    (options.points && !options.points.every(isVec)) ||
    (options.shake && !isVec(options.shake)) ||
    (options.size !== undefined && !(options.size >= 0 && options.size <= 1))
  )
    return fail('projection')
  let unknown = false,
    best: Solution | undefined
  for (const [index, base] of candidates(pose, target, options).entries()) {
    const unsafe = inspect(base, target, space, options)
    if (unsafe) {
      unknown ||= unsafe === 'unknownSpace'
      continue
    }
    const scores = residual(base, target, options)
    for (const shakeScale of options.shake ? [1, 0.5, 0] : [0]) {
      const display =
        shakeScale === 0
          ? base
          : { ...base, position: add(base.position, mul(options.shake!, shakeScale)) }
      // Validate the actual displayed sweep as well as the shake-free centre line.
      if (shakeScale || options.previousDisplay) {
        const unsafeDisplay = inspect(display, target, space, {
          ...options,
          previous: options.previousDisplay ?? options.previous,
        })
        if (unsafeDisplay) {
          unknown ||= unsafeDisplay === 'unknownSpace'
          continue
        }
      }
      if (shakeScale && inspect(display, target, space, { ...options, previous: base })) continue
      const result = {
        base,
        display,
        candidate: index,
        shakeScale,
        residual: scores,
        unresolved: ['margin', 'aim', 'size'].filter((_, i) => scores[i] > 1e-6),
      }
      if (!best) {
        best = result
        break
      }
      const beats = scores.findIndex((s, i) => Math.abs(s - best!.residual[i]) > 1e-7)
      if (beats >= 0 && scores[beats] < best.residual[beats]) best = result
      break
    }
    if (index === 0 && best && best.unresolved.length === 0) break
  }
  return best ? ok(best) : fail(unknown ? 'unknownSpace' : 'occluded', ['space'])
}
