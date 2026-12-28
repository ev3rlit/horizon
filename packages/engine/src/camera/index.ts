/** @module Camera rigs with explicit lenses, observation-scoped motion and collision-safe framing. */
import { ok, fail, type Result } from '../cinematic/result.js'
import {
  mul,
  add,
  sub,
  length,
  lerp,
  isVec,
  isUnit,
  rotate,
  lookAt,
  transportedUp,
  validLens,
  validPose,
  type Lens,
  type Pose,
  type Quat,
  type Vec3,
} from './space.js'
import { solve, type Space, type Solution } from './solve.js'
export { definitionSchema, defineRig, library, type Definition } from './definition.js'
export {
  fromWorldPose,
  perspective,
  orthographic,
  attach,
  physicalLens,
  focusDistance,
  blurDiameter,
  lookAt,
  slerp,
  project,
  ray,
  zoomAt,
  frameHeight,
  blend,
  toRenderCamera,
  type Lens,
  type Pose,
  type Frame,
  type Quat,
  type Vec3,
} from './space.js'
export {
  solve,
  intersects,
  type Space,
  type Box,
  type HeightField,
  type SolveOptions,
  type Solution,
} from './solve.js'

export type Rig = Readonly<{
  mode: 'follow' | 'mount' | 'orbit' | 'rail'
  lens: Lens
  eye?: Vec3
  offset?: Vec3
  rail?: readonly Vec3[]
  pathTime?: 'distance' | 'segment'
  /** Translate the world axes to the observed target, without inheriting its rotation. */
  pathSpace?: 'world' | 'target'
  /** Smoothstep has zero path velocity at both ends. Target motion is preserved. */
  pathEase?: 'linear' | 'smoothstep'
  damping?: number
  clearanceM?: number
  shakeM?: number
  seed?: number
  yaw?: number
  pitch?: number
  requireSpace?: boolean
  up?: Vec3
  scope?: string
  subtitles?: boolean
  size?: number
}>
export type Observation = Readonly<{
  target: Vec3
  generation: number
  rotation?: Quat
  space?: Space
  points?: readonly Vec3[]
  subject?: string
}>
export type Control = Readonly<{
  seq: number
  dt: number
  aspect: number
  mouseRad?: readonly [number, number]
  stickRadPerS?: readonly [number, number]
  progress?: number
  shake?: Vec3
}>
export type RigState = Readonly<{
  scope: string
  generation: number
  seq: number
  yaw: number
  pitch: number
  seed: number
  base: Pose
  display: Pose
  velocity: Vec3
  boom: number
}>

/** Build a declarative rig, retaining unmodified instructions when deriving another rig. */
export function rig(definition: Rig, changes: Partial<Rig> = {}): Rig {
  return { ...definition, ...changes }
}

/** Flatten a cubic rail with de Casteljau subdivision until the control hull is within 1 mm of its chord. */
export function cubicRail(a: Vec3, b: Vec3, c: Vec3, d: Vec3): Result<readonly Vec3[]> {
  if (![a, b, c, d].every(isVec)) return fail('path')
  const points = [a]
  function visit(start: Vec3, left: Vec3, right: Vec3, end: Vec3, depth: number): boolean {
    const dist = (v: Vec3) => {
      const dir = sub(end, start),
        rel = sub(v, start)
      const t = Math.min(
        1,
        Math.max(0, (rel[0] * dir[0] + rel[1] * dir[1] + rel[2] * dir[2]) / (length(dir) ** 2 || 1)),
      )
      return length(sub(v, lerp(start, end, t)))
    }
    if (Math.max(dist(left), dist(right)) <= 0.001) {
      points.push(end)
      return true
    }
    if (depth === 16) return false
    const p = lerp(start, left, 0.5),
      q = lerp(left, right, 0.5),
      r = lerp(right, end, 0.5)
    const l = lerp(p, q, 0.5),
      h = lerp(q, r, 0.5),
      m = lerp(l, h, 0.5)
    return visit(start, p, l, m, depth + 1) && visit(m, h, r, end, depth + 1)
  }
  return visit(a, b, c, d, 0) ? ok(points) : fail('path')
}

/** Evaluate a polyline by arc length or equal time per segment. */
export function railPoint(
  points: readonly Vec3[],
  progress: number,
  timing: 'distance' | 'segment' = 'distance',
): Result<Vec3> {
  if (points.length < 2 || !points.every(isVec) || !(progress >= 0 && progress <= 1)) return fail('path')
  const weights = points.slice(1).map((p, i) => (timing === 'segment' ? 1 : length(sub(p, points[i]))))
  const total = weights.reduce((a, b) => a + b, 0)
  if (!(total > 0 && Number.isFinite(total))) return fail('path')
  let left = progress * total
  for (const [i, value] of weights.entries()) {
    if (value > 0 && left <= value) return ok(lerp(points[i], points[i + 1], left / value))
    left -= value
  }
  return ok(points[points.length - 1])
}

function orbit(v: Vec3, yaw: number, pitch: number): Vec3 {
  const [x, y, z] = v,
    a = Math.cos(yaw),
    b = Math.sin(yaw),
    k = Math.cos(pitch),
    l = Math.sin(pitch)
  const u = z * k + y * l
  return [x * a + u * b, y * k - z * l, u * a - x * b]
}

/** Compute a candidate. Pass its state back only after acceptance. A repeated input sequence consumes no deltas.
 * @example evaluate({ mode:'follow', lens:perspective(1) }, {target:[0,0,0],generation:1}, {seq:0,dt:0,aspect:2})
 */
export function evaluate(
  plan: Rig,
  observation: Observation,
  input: Control,
  state?: RigState,
): Result<Solution & { state: RigState }> {
  const { generation, target, rotation, space } = observation
  const { seq, dt, aspect, mouseRad = [0, 0], stickRadPerS = [0, 0] } = input
  const scope = plan.scope ?? ''
  const previous = state?.scope === scope && state.generation === generation ? state : undefined
  if (
    !Number.isSafeInteger(generation) ||
    generation < 0 ||
    (space?.generation !== undefined && space.generation !== generation)
  )
    return fail('generation')
  if (
    !Number.isSafeInteger(seq) ||
    seq < 0 ||
    mouseRad.length !== 2 ||
    stickRadPerS.length !== 2 ||
    !Number.isFinite(dt) ||
    dt < 0 ||
    ![...mouseRad, ...stickRadPerS].every(Number.isFinite) ||
    (previous && seq < previous.seq)
  )
    return fail('stale', ['seq'])
  if (
    !['orbit', 'follow', 'mount', 'rail'].includes(plan.mode) ||
    !isVec(target) ||
    !validLens(plan.lens) ||
    (rotation && !isUnit(rotation)) ||
    (previous && !validPose(previous.base)) ||
    ![plan.damping ?? 0, plan.shakeM ?? 0].every((v) => Number.isFinite(v) && v >= 0) ||
    !Number.isFinite(plan.yaw ?? 0) ||
    !Number.isFinite(plan.pitch ?? 0) ||
    !Number.isSafeInteger(plan.seed ?? 1)
  )
    return fail('projection')
  if (plan.requireSpace && !space) return fail('unknownSpace', ['space'])
  const held = previous?.seq === seq
  const yaw = (previous?.yaw ?? plan.yaw ?? 0) + (held ? 0 : mouseRad[0] + dt * stickRadPerS[0])
  const pitch = (previous?.pitch ?? plan.pitch ?? 0) + (held ? 0 : mouseRad[1] + dt * stickRadPerS[1])
  const offset = plan.offset ?? ([0, 0, 3] as const)
  if (!isVec(offset)) return fail('pose', ['offset'])
  const arm = orbit(offset, yaw, pitch)
  let eye = plan.eye ?? add(target, rotation && plan.mode === 'mount' ? rotate(rotation, arm) : arm)
  if (plan.mode === 'rail') {
    const t = input.progress ?? 0
    if (
      !(t >= 0 && t <= 1) ||
      !['linear', 'smoothstep'].includes(plan.pathEase ?? 'linear') ||
      !['world', 'target'].includes(plan.pathSpace ?? 'world')
    )
      return fail('path')
    const progress = plan.pathEase === 'smoothstep' ? t * t * (3 - 2 * t) : t
    const rail = railPoint(plan.rail ?? [], progress, plan.pathTime)
    if (!rail.ok) return rail
    eye = plan.pathSpace === 'target' ? add(target, rail.value) : rail.value
  }
  if (!isVec(eye)) return fail('pose', ['eye'])
  const tau = plan.damping ?? 0.15
  if (previous && tau > 0) eye = lerp(previous.base.position, eye, -Math.expm1(-(held ? 0 : dt) / tau))
  const up =
    plan.up ??
    (plan.mode === 'mount' && rotation
      ? rotate(rotation, [0, 1, 0])
      : previous
        ? transportedUp(previous.base.rotation, eye, target)
        : [0, 1, 0])
  const aim = lookAt(eye, target, up)
  if (!aim.ok) return aim
  const seed = (previous?.seed ?? plan.seed ?? 1) >>> 0
  const next = held ? seed : (Math.imul(seed, 1664525) + 1013904223) >>> 0
  const noise = (shift: number) => (((next >>> shift) & 1023) / 511.5 - 1) * (plan.shakeM ?? 0)
  const shake = input.shake ?? (plan.shakeM ? [noise(0), noise(10), noise(20)] : undefined)
  const result = solve(
    { position: eye, rotation: aim.value, lens: plan.lens },
    target,
    space ?? { boxes: [] },
    {
      aspect,
      previous: previous?.base,
      previousDisplay: previous?.display,
      shake,
      subtitles: plan.subtitles,
      size: plan.size,
      clearanceM: plan.clearanceM,
      subject: observation.subject,
      points: observation.points,
    },
  )
  if (!result.ok) return result
  const { base } = result.value
  const velocity: Vec3 = held
    ? previous.velocity
    : previous && dt > 0
      ? mul(sub(base.position, previous.base.position), 1 / dt)
      : [0, 0, 0]
  return ok({
    ...result.value,
    state: {
      base,
      display: result.value.display,
      velocity,
      seq,
      generation,
      scope,
      yaw,
      pitch,
      seed: next,
      boom: length(sub(base.position, target)),
    },
  })
}
