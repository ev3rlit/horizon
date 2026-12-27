/** Planar root extraction, placement approval and correction of remaining travel. @module */
import { curve, type Curve } from 'everlight-engine/curves'
import { time } from 'everlight-engine/time'
import { quat, transform, type Mat4, type Vec3 } from 'everlight-engine/spatial'
import { pose, type LocalPose, type Mask } from '@everlight/pose'
import { trajectory, xyz } from '@everlight/trajectory'

export type RootAxes = Readonly<{ x?: boolean; z?: boolean; yaw?: boolean }>
export type RootSpan = Readonly<{ start: Mat4; previous: Mat4; reset?: boolean }>
export type ExtractedRoot = Readonly<{ intent: Mat4; extracted: Mat4; residual: Mat4 }>
export type RootPlacement = Readonly<{ owner: string; tick: number; matrix: Mat4 }>
export type ApprovedRoot = Readonly<RootPlacement & { approved: true }>
export type RootSegment = Readonly<{ delta: Mat4; direction: 1 | -1 }>
export type WarpWindow = Readonly<{
  placement: Mat4
  remaining: Mat4
  at: number
  end: number
  dt: number
}>
export type StrideAnchor = Readonly<{
  keys: readonly [string, string, string]
  pole: Vec3
  locked?: Vec3
  policy: 'clamp' | 'reject'
}>
export type StrideResult = Readonly<{
  pose: LocalPose
  rules: readonly { joint: string; goal: Vec3; actual: Vec3; residual: number }[]
}>
const up: Vec3 = [0, 1, 0],
  zero: Vec3 = [0, 0, 0]
function check(ok: unknown): asserts ok {
  if (!ok) throw RangeError('motion.root')
}
function point(m: Mat4) {
  return transform.applyPoint(m, zero)
}
function rigid(m: Mat4) {
  quat.fromMatrix(m)
  return m
}
/** Read the transform relative to an invertible previous frame. */
export function delta(start: Mat4, end: Mat4) {
  return transform.relative(start, end)
}
function planar(m: Mat4, axes: RootAxes) {
  const { translation: t, rotation: q } = transform.local(m)
  const yaw = axes.yaw ? quat.swingTwist(up, q).twist : quat.identity()
  return transform.trs([axes.x ? t[0] : 0, 0, axes.z ? t[2] : 0], yaw, [1, 1, 1])
}
/** Split horizontal and yaw movement relative to clip start; leave tilt, scale and height in the residual. */
export function extractRoot(start: Mat4, end: Mat4): Mat4
export function extractRoot(axes: RootAxes, span: RootSpan, current: Mat4): ExtractedRoot
export function extractRoot(first: Mat4 | RootAxes, second: Mat4 | RootSpan, current?: Mat4) {
  if (!('start' in second)) return delta(first as Mat4, second)
  const axes = first as RootAxes
  check(
    current &&
      (axes.x || axes.z || axes.yaw) &&
      Object.entries(axes).every(([k, v]) => ['x', 'z', 'yaw'].includes(k) && typeof v === 'boolean'),
  )
  const origin = transform.inverse(planar(second.start, axes))
  const extract = (m: Mat4) => transform.compose(planar(m, axes), origin)
  const extracted = extract(current)
  const intent = second.reset ? transform.identity() : delta(extract(second.previous), extracted)
  return { extracted, intent, residual: delta(extracted, current) }
}
/** Remove the complete extracted component once, using the same source transform. */
export function removeRoot(root: Mat4 | ExtractedRoot, current: Mat4) {
  if (!('extracted' in root)) return delta(root, current)
  const residual = delta(root.extracted, current)
  check(residual.every((x, i) => Math.abs(x - root.residual[i]) <= 1e-9))
  return residual
}
/** Compose raw transforms or apply a rigid approval from the placement owner at a strictly later tick. */
export function applyRoot(placement: Mat4, request: Mat4): Mat4
export function applyRoot(approved: ApprovedRoot, placement: RootPlacement): RootPlacement
export function applyRoot(a: Mat4 | ApprovedRoot, b: Mat4 | RootPlacement) {
  if (!('owner' in a) && !('owner' in b)) return transform.compose(a, b)
  check(
    'owner' in a &&
      'owner' in b &&
      a.approved === true &&
      a.owner &&
      a.owner === b.owner &&
      Number.isSafeInteger(a.tick) &&
      Number.isSafeInteger(b.tick) &&
      a.tick > b.tick,
  )
  return { owner: a.owner, tick: a.tick, matrix: transform.compose(b.matrix, rigid(a.matrix)) }
}
/** Compose loop segments in order, using inverse deltas on reverse traversal. */
export function accumulate(a: Mat4, b: Mat4): Mat4
export function accumulate(segments: readonly RootSegment[]): Mat4
export function accumulate(a: Mat4 | readonly RootSegment[], b?: Mat4) {
  if (b) return transform.compose(a as Mat4, b)
  return (a as readonly RootSegment[]).reduce<Mat4>((acc, s) => {
    check(s.direction === 1 || s.direction === -1)
    const m = rigid(s.delta)
    return transform.compose(acc, s.direction === 1 ? m : transform.inverse(m))
  }, transform.identity())
}
/** Correct the predicted world endpoint over the remaining window before collision acceptance. */
export function warp(p: Vec3, correction: Vec3, alpha: number): Vec3
export function warp(window: WarpWindow, target: Mat4, intent: Mat4): Mat4
export function warp(p: Vec3 | WarpWindow, target: Mat4, step: number | Mat4) {
  if (!('placement' in p) && typeof step === 'number')
    return xyz((i) => p[i] + target[i] * time.clamp(step, 0, 1))
  check(
    'placement' in p &&
      typeof step !== 'number' &&
      [p.at, p.end, p.dt].every(Number.isFinite) &&
      p.end > p.at &&
      p.dt >= 0 &&
      p.dt <= p.end - p.at + 1e-12,
  )
  const w = Math.min(1, p.dt / (p.end - p.at)),
    now = transform.compose(rigid(p.placement), rigid(step))
  const end = transform.compose(now, rigid(p.remaining))
  const a = point(now),
    b = point(end),
    c = point(rigid(target))
  const yaw = quat.multiply(
    transform.extractTwist(up, target),
    quat.inverse(transform.extractTwist(up, end)),
  )
  const q = quat.multiply(quat.slerp(quat.identity(), yaw, w), quat.fromMatrix(now))
  const t = xyz((i) => (i === 1 ? a[i] : a[i] + w * (c[i] - b[i])))
  return delta(p.placement, transform.trs(t, q, [1, 1, 1]))
}
/** Rotate a direction or apply a weighted yaw correction to selected joints in their parent frames. */
export function orientationWarp(v: Vec3, yaw: number): Vec3
export function orientationWarp(yaw: number, mask: Mask, l: LocalPose): LocalPose
export function orientationWarp(a: Vec3 | number, b: number | Mask, l?: LocalPose) {
  if (typeof a !== 'number' && typeof b === 'number')
    return transform.applyVector(transform.rotation(quat.fromAxisAngle(up, b)), a)
  check(typeof a === 'number' && typeof b !== 'number' && l && Number.isFinite(a))
  let result = l
  for (const [key, w] of Object.entries(b)) {
    check(w >= 0 && w <= 1)
    const local = pose.get(key, result)
    result = pose.set(
      key,
      { ...local, rotation: quat.multiply(quat.fromAxisAngle(up, w * a), local.rotation) },
      result,
    )
  }
  return result
}
/** Scale horizontal reach around each limb root and solve pinned feet against their original world goals. */
export function strideWarp(p: Vec3, scale: number): Vec3
export function strideWarp(scale: number, anchors: readonly StrideAnchor[], l: LocalPose): StrideResult
export function strideWarp(
  a: number | Vec3,
  b: number | readonly StrideAnchor[],
  l?: LocalPose,
): Vec3 | StrideResult {
  if (typeof a !== 'number' && typeof b === 'number') {
    if (!(b >= 0 && Number.isFinite(b))) throw RangeError('motion.stride')
    return xyz((i) => (i === 1 ? a[i] : a[i] * b))
  }
  check(typeof a === 'number' && Number.isFinite(a) && a >= 0 && typeof b !== 'number' && l)
  let result = l
  const before = pose.forward(l),
    written = new Set<string>()
  const rules = b.map(({ keys, pole, locked, policy }) => {
    check(
      keys.length === 3 &&
        keys.every((k) => !written.has(k)) &&
        (policy === 'reject' || policy === 'clamp'),
    )
    keys.forEach((k) => written.add(k))
    const joint = keys[2],
      root = point(pose.at(keys[0], before)),
      tip = point(pose.at(joint, before))
    const goal = locked ?? xyz((i) => (i === 1 ? tip[i] : root[i] + a * (tip[i] - root[i])))
    result = pose.reachWithReport(keys, goal, pole, policy, result).value
    return { joint, goal, policy }
  })
  const after = pose.forward(result)
  return {
    pose: result,
    rules: rules.map(({ joint, goal, policy }) => {
      const actual = point(pose.at(joint, after)),
        residual = trajectory.distance(actual, goal)
      check(policy !== 'reject' || residual <= 1e-8)
      return { joint, goal, actual, residual }
    }),
  }
}
/** Invert the designated monotone distance branch and resolve stationary plateaus explicitly. */
export function distanceMatch(distance: number, length: number): number
export function distanceMatch(
  distance: number,
  branch: { start: number; end: number; stop?: 'first' | 'last' | 'reject' },
  map: Curve,
): number
export function distanceMatch(
  d: number,
  branch: number | { start: number; end: number; stop?: 'first' | 'last' | 'reject' },
  map?: Curve,
) {
  if (typeof branch === 'number') return time.clamp(time.normalize(d, 0, branch), 0, 1)
  check(
    map &&
      map.axis === 's' &&
      map.unit === 'm' &&
      branch.start >= map.keys[0].x &&
      branch.end <= map.keys.at(-1)!.x,
  )
  return curve.invert(map, d, branch.start, branch.end, branch.stop)
}
/** Match speed against a positive reference or explicitly return zero at a stationary reference. */
export function speedMatch(speed: number, reference: number, stop: 'reject' | 'hold' = 'reject') {
  check(Number.isFinite(speed) && ['reject', 'hold'].includes(stop))
  if (reference === 0 && stop === 'hold') return 0
  return time.normalize(speed, 0, reference)
}
/** Rebase an authored sample by the rigid map from the source landmark to the target. */
export function align(source: Mat4, target: Mat4, sample?: Mat4) {
  if (!sample) return delta(source, target)
  return transform.compose(rigid(target), delta(rigid(source), sample))
}
