import { quat, transform, type Mat4, type Vec3 } from 'everlight-engine/spatial'

export type Hinge = Readonly<{
  key: string
  parent: string | null
  /** Joint axis in the parent frame. The tip and center are in the rotating link frame. */
  axis: Vec3
  tip: Vec3
  center: Vec3
  mass: number
  inertia: Vec3
  min: number
  max: number
}>
export type JointState = Readonly<{ angle: number; rate: number; integral?: number }>
export type JointGoal = Readonly<{
  angle: number
  rate: number
  kp: number
  kd: number
  ki?: number
  limit: number
}>
export type Mechanism = Readonly<{
  links: readonly Hinge[]
  root: Vec3
  gravity: Vec3
  state: Readonly<Record<string, JointState>>
  drives: readonly { axis: string; owner: 'pose' | 'passive' | 'motor' }[]
  goals: Readonly<Record<string, JointGoal>>
  tipForces?: Readonly<Record<string, Vec3>>
}>
type Motor = (
  error: number,
  rate: number,
  integral: number,
  h: number,
  kp: number,
  kd: number,
  ki: number,
  limit: number,
) => { torque: number; saturation: number; integral: number }
const zero: Vec3 = [0, 0, 0]
const add = (v: Vec3, w: Vec3, s = 1): Vec3 => [v[0] + w[0] * s, v[1] + w[1] * s, v[2] + w[2] * s]
const dot = (v: Vec3, w: Vec3) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2]
const cross = (v: Vec3, w: Vec3): Vec3 => [
  v[1] * w[2] - v[2] * w[1],
  v[2] * w[0] - v[0] * w[2],
  v[0] * w[1] - v[1] * w[0],
]
function vector(v: Vec3) {
  if (v.length !== 3 || !v.every(Number.isFinite)) throw RangeError('control.vector')
  return v
}
function verify(m: Mechanism) {
  const keys = new Set<string>()
  const owners = new Map(m.drives.map((d) => [d.axis, d.owner]))
  if (!m.links.length || m.links.length > 64) throw RangeError('control.budget')
  if (owners.size !== m.drives.length || owners.size !== m.links.length)
    throw RangeError('control.ownership')
  vector(m.root)
  vector(m.gravity)
  for (const l of m.links) {
    const d = owners.get(l.key)
    if (!l.key || keys.has(l.key) || (l.parent !== null && !keys.has(l.parent)))
      throw RangeError('control.hierarchy')
    if (
      !d ||
      !['pose', 'motor', 'passive'].includes(d) ||
      (d === 'motor') !== Object.hasOwn(m.goals, l.key)
    )
      throw RangeError('control.ownership')
    if (!Object.hasOwn(m.state, l.key)) throw RangeError('control.state')
    const s = m.state[l.key]
    if (
      ![l.min, l.max, l.mass, s.angle, s.rate, s.integral ?? 0].every(Number.isFinite) ||
      l.mass <= 0 ||
      l.min > s.angle ||
      s.angle > l.max ||
      vector(l.inertia).some((x) => x <= 0) ||
      Math.hypot(...vector(l.axis)) < 1e-10
    )
      throw RangeError('control.link')
    vector(l.tip)
    vector(l.center)
    keys.add(l.key)
  }
  for (const table of [m.goals, m.state, m.tipForces ?? {}])
    for (const k of Object.keys(table)) if (!keys.has(k)) throw RangeError('control.axis')
  for (const v of Object.values(m.tipForces ?? {})) vector(v)
  return owners
}
type LinkFrame = {
  rotation: Mat4
  axis: Vec3
  origin: Vec3
  tip: Vec3
  center: Vec3
  angular: Vec3
  spinBias: Vec3
  tipBias: Vec3
  centerBias: Vec3
  ancestors: number[]
}
function frames(m: Mechanism) {
  const result: LinkFrame[] = []
  const lookup = new Map<string, LinkFrame>()
  for (const [i, l] of m.links.entries()) {
    const parent = l.parent === null ? undefined : lookup.get(l.parent)
    const s = m.state[l.key],
      basis = parent?.rotation ?? transform.identity()
    const axis = transform.applyVector(basis, add(zero, l.axis, 1 / Math.hypot(...l.axis)))
    const rotation = transform.compose(
      basis,
      transform.trs(zero, quat.fromAxisAngle(l.axis, s.angle), [1, 1, 1]),
    )
    const origin = parent?.tip ?? m.root,
      angular = add(parent?.angular ?? zero, axis, s.rate)
    const spinBias = add(parent?.spinBias ?? zero, cross(parent?.angular ?? zero, axis), s.rate)
    const offset = transform.applyVector(rotation, l.tip),
      com = transform.applyVector(rotation, l.center)
    const bias = (r: Vec3) =>
      add(add(parent?.tipBias ?? zero, cross(spinBias, r)), cross(angular, cross(angular, r)))
    const f = {
      rotation,
      axis,
      origin,
      tip: vector(add(origin, offset)),
      center: vector(add(origin, com)),
      angular: vector(angular),
      spinBias,
      tipBias: bias(offset),
      centerBias: bias(com),
      ancestors: [...(parent?.ancestors ?? []), i],
    }
    result.push(f)
    lookup.set(l.key, f)
  }
  return result
}
// A symmetric positive definite reduced mass matrix has a Cholesky factor.
// Solving in joint coordinates preserves every parent attachment exactly.
function solve(a: number[][], b: number[]) {
  const x = [...b]
  for (let i = 0; i < x.length; i++) {
    for (let j = 0; j <= i; j++) {
      let d = a[i][j]
      for (let k = 0; k < j; k++) d -= a[i][k] * a[j][k]
      if (i === j && !(d > 0)) throw RangeError('control.inertia')
      a[i][j] = i === j ? Math.sqrt(d) : d / a[j][j]
    }
    for (let j = 0; j < i; j++) x[i] -= a[i][j] * x[j]
    x[i] /= a[i][i]
  }
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = i + 1; j < x.length; j++) x[i] -= a[j][i] * x[j]
    x[i] /= a[i][i]
    if (!Number.isFinite(x[i])) throw RangeError('control.overflow')
  }
  return x
}
function integrate(m: Mechanism, h: number, motor: Motor) {
  const owners = verify(m),
    f = frames(m)
  const active = m.links.flatMap((l, i) => (owners.get(l.key) === 'pose' ? [] : [i]))
  const index = new Map(active.map((i, j) => [i, j]))
  const mass = active.map(() => active.map(() => 0)),
    loads = active.map(() => 0)
  const commands: Record<string, ReturnType<Motor>> = Object.create(null)
  for (const [i, l] of m.links.entries()) {
    const link = f[i],
      inv = transform.inverse(link.rotation)
    function inertia(v: Vec3) {
      const u = transform.applyVector(inv, v)
      return transform.applyVector(link.rotation, [
        l.inertia[0] * u[0],
        l.inertia[1] * u[1],
        l.inertia[2] * u[2],
      ])
    }
    const bias = add(inertia(link.spinBias), cross(link.angular, inertia(link.angular)))
    const arm = (j: number, p: Vec3) => cross(f[j].axis, add(p, f[j].origin, -1))
    const chain = link.ancestors.filter((j) => index.has(j))
    const force = m.tipForces && Object.hasOwn(m.tipForces, l.key) ? m.tipForces[l.key] : zero
    // Project center-of-mass and rotational inertia through the same ancestor Jacobian.
    for (const j of chain) {
      const a = index.get(j)!,
        linear = arm(j, link.center),
        rot = inertia(f[j].axis)
      loads[a] +=
        l.mass * dot(linear, add(m.gravity, link.centerBias, -1)) +
        dot(arm(j, link.tip), force) -
        dot(f[j].axis, bias)
      for (const k of chain)
        mass[a][index.get(k)!] += l.mass * dot(linear, arm(k, link.center)) + dot(rot, f[k].axis)
    }
    if (owners.get(l.key) === 'motor') {
      const g = m.goals[l.key],
        s = m.state[l.key],
        d = g.angle - s.angle
      if (g.angle < l.min || g.angle > l.max) throw RangeError('control.goal')
      const r = motor(
        Math.atan2(Math.sin(d), Math.cos(d)),
        g.rate - s.rate,
        s.integral ?? 0,
        h,
        g.kp,
        g.kd,
        g.ki ?? 0,
        g.limit,
      )
      commands[l.key] = r
      loads[index.get(i)!] += r.torque
    }
  }
  const acceleration = solve(mass, loads)
  const state = Object.fromEntries(
    m.links.map((l, i) => {
      const s = m.state[l.key],
        idx = index.get(i)
      if (idx === undefined) return [l.key, s]
      const rate = s.rate + h * acceleration[idx]
      const angle = Math.max(l.min, Math.min(l.max, s.angle + rate * h))
      const stop = (angle === l.max && rate > 0) || (angle === l.min && rate < 0)
      if (![rate, angle].every(Number.isFinite)) throw RangeError('control.overflow')
      return [l.key, { angle, rate: stop ? 0 : rate, integral: commands[l.key]?.integral ?? 0 }]
    }),
  )
  return {
    state,
    commands,
    acceleration: Object.fromEntries(active.map((i, k) => [m.links[i].key, acceleration[k]])),
  }
}
/** Advance a fixed-base 3D hinge tree under gravity, tip forces and saturated joint drives.
 * Parent links precede children and pose-owned coordinates are prescribed by the caller. */
export function articulated(m: Mechanism, dt: number, substeps: number, motor: Motor) {
  if (!(dt > 0 && Number.isFinite(dt) && Number.isInteger(substeps) && substeps >= 1 && substeps <= 4))
    throw RangeError('motion.stepBudget')
  let out = integrate(m, dt / substeps, motor)
  for (let i = 1; i < substeps; i++) out = integrate({ ...m, state: out.state }, dt / substeps, motor)
  const links = frames({ ...m, state: out.state }).map((f, i) => ({
    key: m.links[i].key,
    tip: f.tip,
    origin: f.origin,
    center: f.center,
    angular: f.angular,
    rotation: f.rotation,
  }))
  return { ...out, links }
}

export type Phase = 'game' | 'tracking' | 'fallen' | 'supported' | 'rising'
export type Recovery = Readonly<{ phase: Phase; stableTicks: number; generation: number }>
export type RecoveryInput = Readonly<{
  engage: boolean
  fallen: boolean
  supported: boolean
  dynamicMargin: number
  upright: boolean
  velocity: Vec3
  angularVelocity: Vec3
}>
/** Advance a fall recovery by at most one phase and emit root velocity only when ownership changes.
 * Rising requires sustained dynamic support and loss of support cancels the transfer. */
export function recovery(s: Recovery, input: RecoveryInput, holdTicks: number) {
  if (
    ![holdTicks, s.stableTicks, s.generation].every((x) => Number.isSafeInteger(x) && x >= 0) ||
    holdTicks < 1 ||
    !Number.isFinite(input.dynamicMargin)
  )
    throw RangeError('control.recovery')
  vector(input.velocity)
  vector(input.angularVelocity)
  const stable = input.supported && input.dynamicMargin >= 0
  let phase = s.phase
  let ticks = stable ? s.stableTicks + 1 : 0
  switch (s.phase) {
    case 'game':
      if (input.engage) phase = 'tracking'
      break
    case 'tracking':
      if (input.fallen) phase = 'fallen'
      else if (!input.engage && stable && input.upright && ticks >= holdTicks) phase = 'game'
      break
    case 'fallen':
      if (stable) phase = 'supported'
      break
    case 'supported':
      if (!stable) phase = 'fallen'
      else if (ticks >= holdTicks) phase = 'rising'
      break
    case 'rising':
      if (!stable) phase = 'fallen'
      else if (input.upright && !input.fallen && ticks >= holdTicks) phase = 'game'
      break
    default:
      throw RangeError('control.phase')
  }
  const changed = phase !== s.phase
  if (changed) ticks = 0
  const handoff = changed && (phase === 'game' || s.phase === 'game')
  const generation = s.generation + Number(handoff)
  if (!Number.isSafeInteger(generation) || !Number.isSafeInteger(ticks))
    throw RangeError('control.recovery')
  const owner = phase === 'game' ? 'game' : 'physics'
  const drive =
    phase === 'game' ? 'pose' : phase === 'tracking' || phase === 'rising' ? 'motor' : 'passive'
  return {
    state: { phase, stableTicks: ticks, generation },
    owner,
    drive,
    handoff: handoff
      ? { owner, generation, velocity: input.velocity, angularVelocity: input.angularVelocity }
      : undefined,
  } as const
}
