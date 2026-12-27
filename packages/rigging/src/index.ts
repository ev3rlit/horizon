/** Typed control sources, space switches and reusable rig recipes. @module */
import { joint, skeleton, type Skeleton } from '@everlight/articulation'
import { pose, type LocalPose } from '@everlight/pose'
import { kinematics } from '@everlight/kinematics'
import { curve, type Curve } from 'everlight-engine/curves'
import { constraint, type Rule } from 'everlight-engine/constraints'
import {
  quat,
  transform,
  type Mat4,
  type Plane,
  type Vec3,
  type Quat,
  requireSpatial as check,
} from 'everlight-engine/spatial'
export type Control = Readonly<{ key: string; frame: Mat4; local: Mat4 }>
export type Parameter = Readonly<{
  key: string
  min: number
  max: number
  unit: string
  initial: number
}>
export type Channel = Readonly<{ param: Parameter; clock: string }>
export type Target = Readonly<{ key: string; axis: Vec3; component: 'translation' | 'rotation' }>
export type Driver = Readonly<{ channel: Channel; curve: Curve; target: Target }>
export type RigSpec = Readonly<{
  skeleton: Skeleton
  controls: readonly Control[]
  channels: readonly Channel[]
  drivers: readonly Driver[]
  rules: readonly Rule[]
  ports: readonly string[]
}>
export type RigInput = Readonly<Record<string, { value: number; unit: string; clock: string }>>
export type RigFrame = Readonly<{ value: LocalPose; rules: readonly Rule[] }>
/** Declare a named handle with an invertible reference frame and local rest transform. */
function control(key: string, frame: Mat4, rest: Mat4 = transform.identity()): Control {
  check(key, 'rig.control')
  transform.inverse(frame)
  return { key, frame, local: transform.compose(transform.identity(), rest) }
}
/** Change a handle's reference frame while keeping its world anchor fixed. */
function switchSpace(newFrame: Mat4, anchor: Mat4, c: Control): Control {
  return control(c.key, newFrame, transform.relative(newFrame, anchor))
}
/** Define a bounded scalar parameter with an in-range initial value and a unit. */
function parameter(
  key: string,
  [min, max]: readonly [number, number],
  unit: string,
  initial = 0,
): Parameter {
  check(
    key && unit && [min, max, initial].every(Number.isFinite) && min <= initial && initial <= max,
    'rig.parameter',
    key,
  )
  return { key, min, max, unit, initial }
}
/** Associate a control parameter with a named sampling clock. */
function channel(param: Parameter, clock: string): Channel {
  check(clock, 'rig.clock')
  return { param, clock }
}
/** Map a channel through a unit-compatible curve onto one local translation or rotation axis. */
function map(channel: Channel, shape: Curve, target: Target): Driver {
  check(
    shape.axis === channel.param.unit &&
      shape.unit === (target.component === 'translation' ? 'm' : 'rad'),
    'rig.unit',
    channel.param.key,
  )
  check(Math.abs(Math.hypot(...target.axis) - 1) < 1e-8, 'rig.axis', target.key)
  return { channel, curve: shape, target }
}
/** Check control ownership, channel references, driver axes and unique constraint keys. */
function validate(rig: RigSpec) {
  const keys = [...rig.controls.map((c) => c.key), ...rig.channels.map((c) => c.param.key)]
  check(new Set(keys).size === keys.length, 'rig.duplicate')
  check(
    rig.ports.every((k) => rig.channels.some((c) => c.param.key === k)),
    'rig.port',
  )
  const owned = new Set<string>()
  for (const d of rig.drivers) {
    const { key, component } = d.target
    check(!joint.get(key, rig.skeleton).virtual, 'rig.virtual', key)
    check(
      rig.channels.some(
        (c) =>
          c.param.key === d.channel.param.key &&
          c.clock === d.channel.clock &&
          c.param.unit === d.channel.param.unit,
      ),
      'rig.channel',
      d.channel.param.key,
    )
    const id = JSON.stringify([key, component])
    check(!owned.has(id), 'rig.duplicateOwner', key)
    owned.add(id)
    map(d.channel, d.curve, d.target)
  }
  check(new Set(rig.rules.map((r) => r.id)).size === rig.rules.length, 'rig.rules')
  return rig
}
/** Assemble control channels, drivers and solver rules for a single skeleton. */
function define(s: Skeleton, parts: Partial<Omit<RigSpec, 'skeleton'>> = {}): RigSpec {
  return validate({
    controls: [],
    channels: [],
    drivers: [],
    rules: [],
    ports: [],
    ...parts,
    skeleton: s,
  })
}
/** Validate external values against exposed ports, clocks, units and ranges. */
function drive(values: RigInput, rig: RigSpec): RigInput {
  for (const [key, v] of Object.entries(values)) {
    const c = rig.channels.find((c) => c.param.key === key)
    check(c && rig.ports.includes(key), 'rig.private', key)
    check(
      c.param.unit === v.unit &&
        c.clock === v.clock &&
        Number.isFinite(v.value) &&
        c.param.min <= v.value &&
        v.value <= c.param.max,
      'rig.input',
      key,
    )
  }
  return values
}
/** Apply driver curves to a base pose and return the remaining constraints separately. */
function evaluate(input: RigInput, l: LocalPose, rig: RigSpec): RigFrame {
  check(skeleton.same(l.skeleton, rig.skeleton), 'animation.skeletonMismatch')
  drive(input, rig)
  let value = l
  for (const d of rig.drivers) {
    const { key, axis, component } = d.target,
      p = d.channel.param
    const x = curve.sample(d.curve, Object.hasOwn(input, p.key) ? input[p.key].value : p.initial)
    const r = pose.get(key, value),
      t = r.translation
    value = pose.set(
      key,
      component === 'rotation'
        ? { ...r, rotation: quat.multiply(r.rotation, quat.fromAxisAngle(axis, x)) }
        : { ...r, translation: [t[0] + axis[0] * x, t[1] + axis[1] * x, t[2] + axis[2] * x] },
      value,
    )
  }
  return { value, rules: rig.rules }
}
/** Combine compatible rigs and reject overlapping names or transform writers. */
function compose(parts: readonly RigSpec[]) {
  check(
    parts.length && parts.every((r) => skeleton.same(r.skeleton, parts[0].skeleton)),
    'animation.skeletonMismatch',
  )
  return define(parts[0].skeleton, {
    controls: parts.flatMap((r) => r.controls),
    channels: parts.flatMap((r) => r.channels),
    drivers: parts.flatMap((r) => r.drivers),
    ports: parts.flatMap((r) => r.ports),
    rules: parts.flatMap((r) => r.rules),
  })
}
/** Distribute an angular channel across joints using nonnegative shares summing to one. */
function distribute(c: Channel, axis: Vec3, shares: Readonly<Record<string, number>>, r: RigSpec) {
  check(
    Object.values(shares).every((w) => w >= 0) &&
      Math.abs(Object.values(shares).reduce((n, w) => n + w, 0) - 1) < 1e-8 &&
      c.param.unit === 'rad',
    'rig.twist',
  )
  const drivers = Object.entries(shares).map(([key, w]) =>
    map(
      c,
      curve.keyframes(
        [c.param.min, c.param.max].map((x) => ({ x, y: x * w })),
        'rad',
        'rad',
      ),
      { key, axis, component: 'rotation' },
    ),
  )
  return validate({ ...r, drivers: [...r.drivers, ...drivers] })
}
/** Mirror paired controls, driver axes and supported spatial rules across a plane. */
function mirror(
  pairs: Readonly<Record<string, string>>,
  r: RigSpec,
  plane: Plane = { normal: [1, 0, 0], offset: 0 },
) {
  const reflection = transform.reflect(plane),
    linear = transform.reflect({ ...plane, offset: 0 })
  const key = (k: string) => joint.symmetry(k, pairs)
  const local = (m: Mat4) => transform.compose(linear, transform.compose(m, linear))
  const global = (m: Mat4) => transform.compose(reflection, transform.compose(m, linear))
  const direction = (v: Vec3) => transform.applyVector(linear, v)
  const point = (p: Vec3) => transform.applyPoint(reflection, p)
  const drivers = r.drivers.map((d) => {
    const t = d.target,
      v = direction(t.axis)
    const axis: Vec3 = t.component === 'rotation' ? [-v[0], -v[1], -v[2]] : v
    return { ...d, target: { ...t, key: key(t.key), axis } }
  })
  const controls = r.controls.map((c) => control(key(c.key), global(c.frame), local(c.local)))
  const rules = r.rules.map((rule): Rule => {
    const refs = rule.refs.map(key)
    switch (rule.kind) {
      case 'aim':
        return { ...rule, refs, axis: direction(rule.axis), target: point(rule.target) }
      case 'position':
        return { ...rule, refs, target: point(rule.target) }
      case 'rotation':
        return { ...rule, refs, target: quat.fromMatrix(local(transform.rotation(rule.target))) }
      case 'distance':
      case 'angle':
      case 'collision':
        return { ...rule, refs }
      default:
        check(false, 'rig.mirrorRule', rule.id)
    }
  })
  return validate({ ...r, controls, rules, drivers })
}
/** Bake solved frames over an inclusive range. Both endpoints and all hard contacts must be present. */
function bake(
  frames: readonly { time: number; value: LocalPose }[],
  [start, end]: readonly [number, number],
  r: RigSpec,
) {
  check(start <= end && start >= 0 && Number.isFinite(end), 'rig.bake')
  const tracks = frames.filter((f) => f.time >= start && f.time <= end)
  check(tracks.length && tracks[0].time === start && tracks.at(-1)!.time === end, 'rig.bakeRange')
  const values = tracks.map((f, i) => {
    check(!i || tracks[i - 1].time < f.time, 'rig.bakeTime', i)
    const value = pose.validate(r.skeleton, f.value),
      state = { frames: pose.forward(value).globals, values: {} }
    for (const rule of r.rules)
      if (rule.active && rule.hard)
        check(constraint.residual(state, rule).satisfied, 'animation.staleContact', rule.id)
    return { time: f.time - start, value }
  })
  return { frames: values, duration: end - start, loss: { samples: frames.length - values.length } }
}
/** Drive rest lengths along a connected limb using a strictly positive ratio channel. */
function stretchLimb(c: Channel, keys: readonly string[], r: RigSpec) {
  check(c.param.unit === 'ratio' && c.param.min > 0 && keys.length, 'rig.ratio')
  const drivers = keys.map((key, i) => {
    const j = joint.get(key, r.skeleton),
      t = j.rest.translation,
      d = Math.hypot(...t)
    check((!i || j.parent === keys[i - 1]) && d > 0, 'rig.chain', key)
    const shape = curve.keyframes(
      [c.param.min, c.param.max].map((x) => ({ x, y: (x - 1) * d })),
      'ratio',
      'm',
    )
    return map(c, shape, { key, axis: [t[0] / d, t[1] / d, t[2] / d], component: 'translation' })
  })
  return validate({ ...r, drivers: [...r.drivers, ...drivers] })
}
/** Roll three ordered pivots through successive thirds of a normalized phase. */
function footRoll(
  phase: Channel,
  pivots: readonly { key: string; axis: Vec3; radians: number }[],
  r: RigSpec,
) {
  check(phase.param.unit === 'ratio' && pivots.length === 3, 'rig.pivots')
  const drivers = pivots.map(({ key, axis, radians }, i) => {
    const shape = curve.keyframes(
      [
        { x: i / 3, y: 0 },
        { x: (i + 1) / 3, y: radians },
      ],
      'ratio',
      'rad',
    )
    return map(phase, shape, { key, axis, component: 'rotation' })
  })
  return validate({ ...r, drivers: [...r.drivers, ...drivers] })
}
/** Compose drivers separately from the constraints a later solve must satisfy. */
export const rig = {
  /** Assemble control channels, drivers and solver rules for a single skeleton. */
  define,
  /** Declare a named handle with an invertible reference frame and local rest transform. */
  control,
  /** Define a bounded scalar parameter with an in-range initial value and a unit. */
  parameter,
  /** Associate a control parameter with a named sampling clock. */
  channel,
  /** Map a channel through a unit-compatible curve onto one local translation or rotation axis. */
  map,
  /** Validate external values against exposed ports, clocks, units and ranges. */
  drive,
  /** Apply driver curves to a base pose and return the remaining constraints separately. */
  evaluate,
  /** Check control ownership, channel references, driver axes and unique constraint keys. */
  validate,
  /** Combine compatible rigs and reject overlapping names or transform writers. */
  compose,
  /** Change a handle's reference frame while keeping its world anchor fixed. */
  switchSpace,
  /** Mirror paired controls, driver axes and supported spatial rules across a plane. */
  mirror,
  /** Bake solved frames over an inclusive range. Both endpoints and all hard contacts must be present. */
  bake,
  /** Drive rest lengths along a connected limb using a strictly positive ratio channel. */
  stretchLimb,
  /** Roll three ordered pivots through successive thirds of a normalized phase. */
  footRoll,
  /** Compose an offset under the control's parent transform. */
  space: transform.compose,
  /** Bind a driver to a target and recheck exclusive component ownership. */
  bind: (target: Target, driver: Driver, r: RigSpec) =>
    validate({ ...r, drivers: [...r.drivers, { ...driver, target }] }),
  /** Resolve a named group of existing control handles in the requested order. */
  group: (keys: readonly string[], r: RigSpec) =>
    keys.map((k) => {
      const c = r.controls.find((c) => c.key === k)
      check(c, 'rig.control', k)
      return c
    }),
  /** Publish only the listed channels for external input. */
  expose: (ports: readonly string[], r: RigSpec) => validate({ ...r, ports: [...ports] }),
  /** Distribute an angular channel across joints using nonnegative shares summing to one. */
  twistDistribution: distribute,
  /** Drive individual finger joints from a shared curl with per-joint angular limits. */
  fingerCurl: (
    c: Channel,
    joints: readonly { key: string; axis: Vec3; limit: number }[],
    r: RigSpec,
  ) => {
    const drivers = joints.map(({ key, axis, limit }) =>
      map(
        c,
        curve.keyframes(
          [
            { x: 0, y: 0 },
            { x: 1, y: limit },
          ],
          c.param.unit,
          'rad',
        ),
        { key, axis, component: 'rotation' },
      ),
    )
    return validate({ ...r, drivers: [...r.drivers, ...drivers] })
  },
  /** Distribute bending in proportion to joint rest offsets along the spine. */
  spineBend: (c: Channel, axis: Vec3, keys: readonly string[], r: RigSpec) => {
    const lengths = keys.map((k) => Math.hypot(...joint.get(k, r.skeleton).rest.translation)),
      total = lengths.reduce((a, b) => a + b, 0)
    return distribute(c, axis, Object.fromEntries(keys.map((k, i) => [k, lengths[i] / total])), r)
  },
  /** Append an aim condition for a joint's local axis. */
  lookAt: (key: string, target: Vec3, r: RigSpec, axis: Vec3 = [0, 0, 1]) => {
    joint.get(key, r.skeleton)
    return validate({ ...r, rules: [...r.rules, constraint.aim(key + '.aim', key, axis, target)] })
  },
  /** Add hard position and orientation rules for previously sampled foot locks. */
  footPlant: (feet: readonly { key: string; point: Vec3; rotation: Quat }[], r: RigSpec) =>
    validate({
      ...r,
      rules: [
        ...r.rules,
        ...feet.flatMap((f) => {
          joint.get(f.key, r.skeleton)
          return [
            constraint.position(f.key + '.plant', f.key, f.point),
            constraint.rotation(f.key + '.level', f.key, f.rotation),
          ].map(constraint.hard)
        }),
      ],
    }),
  /** Blend FK with an IK candidate and recheck every active hard condition. */
  ikFkBlend: (w: number, fk: LocalPose, ik: RigFrame): RigFrame => {
    const value = pose.mix(w, ik.value, fk)
    for (const r of ik.rules)
      if (r.active && r.hard) {
        if (r.kind === 'position') kinematics.validateContact(r.refs[0], r.target, r.tolerance, value)
        else
          check(
            constraint.residual({ frames: pose.forward(value).globals, values: {} }, r).satisfied,
            'animation.staleContact',
            r.id,
          )
      }
    return { value, rules: ik.rules }
  },
  /** Sample a corrective coefficient from a scalar pose feature. */
  corrective: (feature: number, shape: Curve) => curve.sample(shape, feature),
}
