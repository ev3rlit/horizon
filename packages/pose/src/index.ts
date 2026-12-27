/** Sample sparse motion, compose complete local poses and resolve joint transforms. @module */
import { skeleton, joint, type Skeleton } from '@everlight/articulation'
import {
  compileSkeleton,
  compileRigResult,
  type Rig as LegacyRig,
  type RigPlan,
  type RigTrace,
  type Skeleton as LegacySkeleton,
  type JointPose,
} from 'everlight-engine/animation'
import { solveRigidChain } from 'everlight-engine/solver'
import { EngineFault } from 'everlight-engine/result'
import {
  quat,
  transform,
  requireSpatial as check,
  type TRS,
  type Vec3,
  type Mat4,
  type Quat,
  type Plane,
} from 'everlight-engine/spatial'

type Table<T> = Readonly<Record<string, T>>
export type LocalPose = Readonly<{ kind: 'local'; skeleton: Skeleton; locals: Table<TRS> }>
export type ResolvedPose = Readonly<{ kind: 'resolved'; skeleton: Skeleton; globals: Table<Mat4> }>
export type PosePatch = Readonly<{ kind: 'patch'; skeleton: Skeleton; locals: Table<Partial<TRS>> }>
export type PoseDelta = Readonly<{ kind: 'delta'; skeleton: Skeleton; locals: Table<TRS> }>
export type Mask = Table<number>
export type PoseTrack = Readonly<{
  key: string
  times: readonly number[]
  interpolation: 'LINEAR' | 'STEP'
}> &
  (
    | { component: 'translation' | 'scale'; values: readonly Vec3[] }
    | { component: 'rotation'; values: readonly Quat[] }
  )
export type BoundClip = Readonly<{ skeleton: Skeleton; tracks: readonly PoseTrack[] }>
const zero: Vec3 = [0, 0, 0],
  one: Vec3 = [1, 1, 1]
function table<T>(s: Skeleton, fn: (key: string) => T): Table<T> {
  return Object.fromEntries(s.keys.map((k) => [k, fn(k)]))
}
function zip(a: Vec3, b: Vec3, op: (x: number, y: number) => number): Vec3 {
  return [op(a[0], b[0]), op(a[1], b[1]), op(a[2], b[2])]
}
function interpolate(a: Vec3, b: Vec3, t: number) {
  return zip(a, b, (x, y) => x + (y - x) * t)
}
function range(t: number) {
  check(t >= 0 && t <= 1 && Number.isFinite(t), 'animation.weight')
  return t
}
function compatible(s: Skeleton, t: Skeleton) {
  check(skeleton.same(s, t), 'animation.skeletonMismatch')
}
function checked(t: TRS, k: string): TRS {
  check(t && t.translation && t.rotation && t.scale, 'animation.missingTransform', k)
  transform.trs(t.translation, t.rotation, t.scale)
  return { translation: [...t.translation], rotation: [...t.rotation], scale: [...t.scale] }
}
/** Build a local pose with exactly one validated TRS for each skeleton key. */
function fromTransforms(s: Skeleton, locals: Table<TRS>): LocalPose {
  check(Object.keys(locals).length === s.keys.length, 'animation.jointCount')
  return {
    kind: 'local',
    skeleton: s,
    locals: table(s, (k) => {
      check(Object.hasOwn(locals, k), 'animation.joint', k)
      return checked(locals[k], k)
    }),
  }
}
/** Build a complete local pose from the skeleton's declared rest transforms. */
function rest(s: Skeleton) {
  return fromTransforms(
    s,
    table(s, (k) => joint.get(k, s).rest),
  )
}
/** Read one joint's parent-relative TRS from a local pose. */
function get(k: string, l: LocalPose) {
  check(l.kind === 'local' && Object.hasOwn(l.locals, k), 'animation.joint', k)
  return l.locals[k]
}
/** Replace one joint's local transform without modifying the input pose. */
function set(k: string, r: TRS, l: LocalPose): LocalPose {
  get(k, l)
  return { ...l, locals: { ...l.locals, [k]: checked(r, k) } }
}
/** Declare a sparse pose patch and validate even components that may later be masked out. */
function patchOf(s: Skeleton, locals: Table<Partial<TRS>>): PosePatch {
  const rows = Object.entries(locals).map(([key, v]) => {
    check(
      v && Object.keys(v).every((k) => k === 'translation' || k === 'rotation' || k === 'scale'),
      'animation.component',
      key,
    )
    const full = checked({ ...joint.get(key, s).rest, ...v }, key)
    return [
      key,
      {
        ...(v.translation && { translation: full.translation }),
        ...(v.rotation && { rotation: full.rotation }),
        ...(v.scale && { scale: full.scale }),
      },
    ]
  })
  return { kind: 'patch', skeleton: s, locals: Object.fromEntries(rows) }
}
/** Override only the translation, rotation or scale components present in a patch. */
function fill(p: PosePatch, l: LocalPose) {
  check(p.kind === 'patch' && l.kind === 'local', 'animation.poseKind')
  compatible(p.skeleton, l.skeleton)
  patchOf(p.skeleton, p.locals)
  return fromTransforms(
    l.skeleton,
    table(l.skeleton, (k) =>
      Object.hasOwn(p.locals, k) ? { ...get(k, l), ...p.locals[k] } : get(k, l),
    ),
  )
}
function validateMask(mask: Mask, s: Skeleton) {
  for (const [k, v] of Object.entries(mask)) {
    joint.get(k, s)
    range(v)
  }
}
/** Extract a patch of selected joints, omitting zero-weight keys. */
function extract(mask: Mask, l: LocalPose) {
  validateMask(mask, l.skeleton)
  return patchOf(
    l.skeleton,
    Object.fromEntries(
      Object.keys(mask)
        .filter((k) => mask[k] > 0)
        .map((k) => [k, get(k, l)]),
    ),
  )
}
/** Blend only supplied components by mask weight times layer strength. Both weights must lie in the unit interval. */
function layer(mask: Mask, p: PosePatch, w: number, l: LocalPose): LocalPose {
  check(p.kind === 'patch' && l.kind === 'local', 'animation.poseKind')
  compatible(p.skeleton, l.skeleton)
  validateMask(mask, l.skeleton)
  range(w)
  patchOf(p.skeleton, p.locals)
  const values = { ...l.locals }
  for (const [k, b] of Object.entries(p.locals)) {
    const t = w * (Object.hasOwn(mask, k) ? mask[k] : 0),
      a = get(k, l)
    if (t === 0) continue
    values[k] = {
      translation: b.translation ? interpolate(a.translation, b.translation, t) : a.translation,
      rotation: b.rotation ? quat.slerp(a.rotation, b.rotation, t) : a.rotation,
      scale: b.scale ? interpolate(a.scale, b.scale, t) : a.scale,
    }
  }
  return fromTransforms(l.skeleton, values)
}
/** Interpolate complete poses on the same skeleton, with zero retaining the base pose. */
function mix(w: number, target: LocalPose, l: LocalPose) {
  return layer(
    table(l.skeleton, () => 1),
    { ...target, kind: 'patch' },
    w,
    l,
  )
}
/** Blend local poses with nonnegative weights of positive total and a common rotation hemisphere. */
function blend(weights: readonly number[], poses: readonly LocalPose[]): LocalPose {
  const sum = weights.reduce((a, b) => a + b, 0)
  check(
    poses.length === weights.length && weights.every((x) => x >= 0) && Number.isFinite(sum) && sum > 0,
    'animation.weights',
  )
  const s = poses[0].skeleton
  poses.forEach((p) => compatible(s, p.skeleton))
  return fromTransforms(
    s,
    table(s, (k) => {
      const rows = poses.map((l) => get(k, l))
      const avg = (c: 'translation' | 'scale') =>
        rows.reduce((a, b, i) => zip(a, b[c], (x, y) => x + (y * weights[i]) / sum), zero)
      return {
        translation: avg('translation'),
        scale: avg('scale'),
        rotation: quat.average(
          rows.map((x) => x.rotation),
          weights,
          rows[weights.indexOf(Math.max(...weights))].rotation,
        ),
      }
    }),
  )
}
function positive(v: Vec3) {
  check(
    v.every((x) => x > 0 && Number.isFinite(x)),
    'animation.deltaScale',
  )
  return v
}
/** Compute parent-space translation differences, relative rotations and positive scale ratios. */
function delta(ref: LocalPose, l: LocalPose): PoseDelta {
  compatible(ref.skeleton, l.skeleton)
  return {
    kind: 'delta',
    skeleton: l.skeleton,
    locals: table(l.skeleton, (k) => {
      const a = get(k, ref),
        b = get(k, l)
      return {
        translation: zip(b.translation, a.translation, (x, y) => x - y),
        rotation: quat.multiply(quat.inverse(a.rotation), b.rotation),
        scale: positive(zip(positive(b.scale), positive(a.scale), (x, y) => x / y)),
      }
    }),
  }
}
/** Attenuate translation, rotation and scale ratios toward the identity delta. */
function scaleDelta(w: number, d: PoseDelta): PoseDelta {
  check(d.kind === 'delta', 'animation.poseKind')
  range(w)
  return {
    ...d,
    locals: table(d.skeleton, (k) => {
      const b = d.locals[k]
      return {
        translation: interpolate(zero, b.translation, w),
        rotation: quat.slerp(quat.identity(), b.rotation, w),
        scale: interpolate(one, positive(b.scale), w),
      }
    }),
  }
}
/** Apply a weighted delta on the right of the current rotation. Scale components must be positive. */
function add(d: PoseDelta, w: number, l: LocalPose): LocalPose {
  compatible(d.skeleton, l.skeleton)
  const scaled = scaleDelta(w, d)
  return fromTransforms(
    l.skeleton,
    table(l.skeleton, (k) => {
      const a = get(k, l),
        b = scaled.locals[k]
      return {
        translation: zip(a.translation, b.translation, (x, y) => x + y),
        rotation: quat.multiply(a.rotation, b.rotation),
        scale: zip(positive(a.scale), b.scale, (x, y) => x * y),
      }
    }),
  )
}
/** Undo a full delta by reversing translation, local rotation and scale ratios. */
function subtract(d: PoseDelta, l: LocalPose) {
  return add(
    {
      ...d,
      locals: table(d.skeleton, (k) => {
        const r = d.locals[k]
        return {
          translation: zip(zero, r.translation, (x, y) => x - y),
          rotation: quat.inverse(r.rotation),
          scale: zip(one, positive(r.scale), (x, y) => x / y),
        }
      }),
    },
    1,
    l,
  )
}
/** Accumulate parent-first affine transforms, preserving shear for downstream geometry. */
function forward(l: LocalPose): ResolvedPose {
  check(l.kind === 'local', 'animation.local')
  const globals: Record<string, Mat4> = Object.create(null)
  for (const { key: k, parent: p } of l.skeleton.joints) {
    const t = get(k, l),
      m = transform.trs(t.translation, t.rotation, t.scale)
    globals[k] = p === null ? m : transform.compose(globals[p], m)
  }
  return { kind: 'resolved', skeleton: l.skeleton, globals }
}
/** Read an accumulated affine transform from a resolved pose by joint key. */
function at(k: string, g: ResolvedPose) {
  check(g.kind === 'resolved' && Object.hasOwn(g.globals, k), 'animation.joint', k)
  return g.globals[k]
}
/** Recover parent-relative TRS from accumulated transforms. Singular parents or local shear are rejected. */
function toLocal(g: ResolvedPose) {
  return fromTransforms(
    g.skeleton,
    table(g.skeleton, (k) => {
      const p = joint.parent(k, g.skeleton)
      return transform.local(p === null ? at(k, g) : transform.relative(at(p, g), at(k, g)))
    }),
  )
}
/** Sample sparse STEP or LINEAR tracks at nonnegative seconds without rounding source times. */
function sample(clip: BoundClip, t: number): PosePatch {
  check(Number.isFinite(t) && t >= 0, 'animation.time')
  const locals: Record<string, Partial<TRS>> = Object.create(null)
  for (const { key, times, values, component, interpolation } of clip.tracks) {
    joint.get(key, clip.skeleton)
    check(['translation', 'rotation', 'scale'].includes(component), 'animation.component', key)
    check(
      times.length > 0 &&
        times.length === values.length &&
        times.every((x, i) => x >= 0 && Number.isFinite(x) && (!i || x > times[i - 1])),
      'animation.keys',
      key,
      component,
    )
    check(
      interpolation === 'STEP' || interpolation === 'LINEAR',
      'animation.interpolation',
      key,
      component,
    )
    for (const value of values) {
      check(
        value.length === (component === 'rotation' ? 4 : 3) && value.every(Number.isFinite),
        'animation.keys',
        key,
        component,
      )
      if (component === 'rotation')
        check(Math.abs(Math.hypot(...value) - 1) < 1e-8, 'spatial.unitRotation', key)
    }
    check(!Object.hasOwn(locals[key] ?? {}, component), 'animation.duplicate', key, component)
    const i = Math.max(
        0,
        times.findLastIndex((v) => v <= t),
      ),
      j = Math.min(i + 1, times.length - 1)
    const w =
      interpolation === 'STEP' || i === j ? 0 : Math.max(0, (t - times[i]) / (times[j] - times[i]))
    const v =
      component === 'rotation'
        ? quat.slerp(values[i], values[j], w)
        : interpolate(values[i], values[j], w)
    locals[key] = { ...locals[key], [component]: v }
  }
  return patchOf(clip.skeleton, locals)
}
/** Compile v1 joint steps with independent roots to obtain local transforms before FK. */
function bind(source: LegacySkeleton, revision = '1') {
  compileSkeleton(source)
  const input = compileSkeleton({
    ...source,
    joints: source.joints.map((j) => ({ ...j, parent: null })),
  } as LegacySkeleton)
  const meters = { m: 1, km: 1000, cm: 0.01 }[source.space.unit]
  function convert(row: JointPose['joints'][string]): TRS {
    return {
      translation: zip(row.position, zero, (x) => x * meters),
      rotation: row.rotation,
      scale: one,
    }
  }
  const s = skeleton.define(
    source.space.id,
    source.joints.map((j) => skeleton.joint(j.id, j.parent, convert(input.rest.joints[j.id]))),
    revision,
  )
  return {
    skeleton: s,
    inputs: input.inputs,
    /** Evaluate a complete local pose using the declared channel units. */
    read: (channels: unknown) => {
      const result = input.read(channels)
      if (!result.ok) throw new EngineFault(result.error)
      return fromTransforms(
        s,
        table(s, (k) => convert(result.value.joints[k])),
      )
    },
  }
}
/** Read v1 motion with its constraints intact, then undo parent accumulation explicitly. */
function fromRig(source: LegacyRig, revision = '1') {
  const compiled = compileRigResult(source)
  if (!compiled.ok) throw new EngineFault(compiled.error)
  const s = bind(source.skeleton, revision).skeleton
  const meters = { m: 1, cm: 0.01, km: 1000 }[source.skeleton.space.unit]
  const plan = compiled.value
  return {
    skeleton: s,
    duration: plan.duration,
    /** Evaluate a legacy sample and return its constraint and contact reports with the local pose. */
    read: (
      ...args: Parameters<RigPlan['trace']>
    ): {
      value: LocalPose
      constraints: RigTrace['constraints']
      contacts: NonNullable<RigTrace['contacts']>
    } => {
      const result = plan.trace(...args)
      if (!result.ok) throw new EngineFault(result.error)
      const globals = table(s, (k) => {
        const j = result.value.pose.joints[k]
        return transform.trs(
          zip(j.position, zero, (x) => x * meters),
          j.rotation,
          one,
        )
      })
      return {
        value: toLocal({ kind: 'resolved', skeleton: s, globals }),
        constraints: result.value.constraints,
        contacts: result.value.contacts ?? [],
      }
    },
  }
}
/** Solve a rigid two-link reach and report the original target, achieved point and distance error. */
function reachWithReport(
  keys: readonly string[],
  goal: Vec3,
  pole: Vec3,
  policy: 'clamp' | 'reject',
  l: LocalPose,
) {
  check(keys.length === 3, 'animation.chain')
  const g = forward(l)
  for (const [i, k] of keys.entries()) {
    const j = joint.get(k, l.skeleton)
    check(!j.virtual && (!i || j.parent === keys[i - 1]), 'animation.chain', k)
  }
  for (const k of joint.ancestors(keys[0], l.skeleton)) quat.fromMatrix(at(k, g))
  const { report, rows } = solveRigidChain(
    keys.map((k) => at(k, g)),
    pole,
    goal,
    policy,
  )
  let value = l
  for (const [i, key] of keys.slice(0, 2).entries()) {
    const parent = joint.parent(key, l.skeleton)
    const parentRotation =
      parent === null ? quat.identity() : i === 1 ? rows[0].rotation : quat.fromMatrix(at(parent, g))
    const rotation = quat.multiply(quat.inverse(parentRotation), rows[i].rotation)
    value = set(key, { ...get(key, l), rotation }, value)
  }
  const actual = transform.applyPoint(at(keys[2], forward(value)), zero)
  return { value, report, goal, actual, residual: Math.hypot(...zip(actual, goal, (x, y) => x - y)) }
}
/** Estimate linear, angular and logarithmic scale rates over a positive time interval. */
function velocity(prev: LocalPose, dt: number, l: LocalPose) {
  check(Number.isFinite(dt) && dt > 0, 'animation.dt')
  const d = delta(prev, l)
  return {
    skeleton: l.skeleton,
    values: table(l.skeleton, (k) => {
      const x = d.locals[k]
      return {
        translation: zip(x.translation, zero, (a) => a / dt),
        angular: zip(quat.log(x.rotation), zero, (a) => (2 * a) / dt),
        scale: zip(x.scale, zero, (a) => Math.log(a) / dt),
      }
    }),
  }
}
/** Extrapolate a pose using measured rates up to a caller-supplied time limit. */
function predict(v: ReturnType<typeof velocity>, horizon: number, l: LocalPose, limit: number) {
  check(horizon >= 0 && horizon <= limit && Number.isFinite(limit), 'animation.horizon')
  compatible(v.skeleton, l.skeleton)
  return fromTransforms(
    l.skeleton,
    table(l.skeleton, (k) => {
      const a = get(k, l),
        b = v.values[k]
      return {
        translation: zip(a.translation, b.translation, (x, y) => x + horizon * y),
        rotation: quat.multiply(a.rotation, quat.exp(zip(b.angular, zero, (x) => (x * horizon) / 2))),
        scale: zip(a.scale, b.scale, (x, y) => x * Math.exp(y * horizon)),
      }
    }),
  )
}
/** Pure pose operations. Sparse rows omit unanimated components. */
export const pose = {
  /** Build a complete local pose from the skeleton's declared rest transforms. */
  rest,
  /** Read one joint's parent-relative TRS from a local pose. */
  get,
  /** Replace one joint's local transform without modifying the input pose. */
  set,
  /** Build a local pose with exactly one validated TRS for each skeleton key. */
  fromTransforms,
  /** Complete a sparse patch from the base pose, preserving explicit zeros. */
  fill,
  /** Override only the translation, rotation or scale components present in a patch. */
  patch: fill,
  /** Declare a sparse pose patch and validate even components that may later be masked out. */
  patchOf,
  /** Copy the local transforms selected by positive mask entries into a sparse patch. */
  extract,
  /** Extract a patch of selected joints, omitting zero-weight keys. */
  mask: extract,
  /** Blend only supplied components by mask weight times layer strength. Both weights must lie in the unit interval. */
  layer,
  /** Interpolate complete poses on the same skeleton, with zero retaining the base pose. */
  mix,
  /** Blend local poses with nonnegative weights of positive total and a common rotation hemisphere. */
  blend,
  /** Compute parent-space translation differences, relative rotations and positive scale ratios. */
  delta,
  /** Apply a weighted delta on the right of the current rotation. Scale components must be positive. */
  add,
  /** Attenuate translation, rotation and scale ratios toward the identity delta. */
  scaleDelta,
  /** Undo a full delta by reversing translation, local rotation and scale ratios. */
  subtract,
  /** Accumulate parent-first affine transforms, preserving shear for downstream geometry. */
  forward,
  /** Recover parent-relative TRS from accumulated transforms. Singular parents or local shear are rejected. */
  toLocal,
  /** Read an accumulated affine transform from a resolved pose by joint key. */
  at,
  /** Sample sparse STEP or LINEAR tracks at nonnegative seconds without rounding source times. */
  sample,
  /** Compile legacy joint steps into independent local evaluators while retaining the original hierarchy. */
  bind,
  /** Compile a legacy rig and recover local poses after running its motion and constraints. */
  fromRig,
  /** Solve a rigid two-link reach and report the original target, achieved point and distance error. */
  reachWithReport,
  /** Return an editable local pose after a two-link reach. Choose whether unreachable goals clamp or fail. */
  reach: (
    keys: readonly string[],
    goal: Vec3,
    policy: 'clamp' | 'reject',
    l: LocalPose,
    pole: Vec3 = [0, 1, 0],
  ) => reachWithReport(keys, goal, pole, policy, l).value,
  /** Choose between two complete poses after checking their skeletons agree. */
  when: (condition: boolean, yes: LocalPose, no: LocalPose) => {
    compatible(yes.skeleton, no.skeleton)
    return condition ? yes : no
  },
  /** Estimate linear, angular and logarithmic scale rates over a positive time interval. */
  velocity,
  /** Extrapolate a pose using measured rates up to a caller-supplied time limit. */
  predict,
  /** Evaluate legacy quantity channels into a complete local pose in metres. */
  drive: (channels: unknown, s: LegacySkeleton | ReturnType<typeof bind>) =>
    ('read' in s ? s : bind(s)).read(channels),
  /** Create a local pose with zero translations, identity rotations and unit scales. */
  identity: (s: Skeleton) =>
    fromTransforms(
      s,
      table(s, () => ({ translation: zero, rotation: quat.identity(), scale: one })),
    ),
  /** Check skeleton compatibility and validate every local transform. */
  validate: (s: Skeleton, l: LocalPose) => {
    compatible(s, l.skeleton)
    return fromTransforms(s, l.locals)
  },
  /** Normalize nonzero joint rotations and revalidate the full pose. */
  normalize: (l: LocalPose) =>
    fromTransforms(
      l.skeleton,
      table(l.skeleton, (k) => ({ ...get(k, l), rotation: quat.normalize(get(k, l).rotation) })),
    ),
  /** Mirror accumulated placements through a symmetric key map and restore local transforms. */
  mirror: (map: Table<string>, plane: Plane, l: LocalPose) => {
    const a = transform.reflect(plane),
      b = transform.reflect({ ...plane, offset: 0 }),
      g = forward(l)
    return toLocal({
      ...g,
      globals: table(l.skeleton, (k) =>
        transform.compose(a, transform.compose(at(joint.symmetry(k, map), g), b)),
      ),
    })
  },
  /** Measure squared pose error using positive translation, angular and scale normalizers. */
  distance: (
    metric: { translation: number; rotation: number; scale: number },
    a: LocalPose,
    b: LocalPose,
  ) => {
    compatible(a.skeleton, b.skeleton)
    check(
      Object.values(metric).every((x) => x > 0 && Number.isFinite(x)),
      'animation.metric',
    )
    return a.skeleton.keys.reduce((sum, k) => {
      const x = get(k, a),
        y = get(k, b)
      return (
        sum +
        (Math.hypot(...zip(x.translation, y.translation, (u, v) => u - v)) / metric.translation) ** 2 +
        (quat.angle(x.rotation, y.rotation) / metric.rotation) ** 2 +
        (Math.hypot(...zip(x.scale, y.scale, (u, v) => u - v)) / metric.scale) ** 2
      )
    }, 0)
  },
}
