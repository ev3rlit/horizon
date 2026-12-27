/** Explicit one-to-one motion transfer with reference poses and target contact checks. @module */
import { joint, skeleton, type Skeleton } from '@everlight/articulation'
import { pose, type LocalPose } from '@everlight/pose'
import { kinematics } from '@everlight/kinematics'
import { constraint } from 'everlight-engine/constraints'
import { quat, requireSpatial as check, type Vec3, type Quat } from 'everlight-engine/spatial'
type Table<T> = Readonly<Record<string, T>>
export type Pair = Readonly<{ source: string; target: string; axis: Quat; ratio: number }>
export type Mapping = Readonly<{
  source: Skeleton
  target: Skeleton
  pairs: readonly Pair[]
  restA: LocalPose
  restB: LocalPose
}>
export type Anchor = Readonly<{ chain: readonly string[]; goal: Vec3; pole: Vec3 }>
/** Check skeleton revisions, unique correspondence, rotation bases and positive length ratios. */
function validate(m: Mapping) {
  check(
    skeleton.same(m.source, m.restA.skeleton) && skeleton.same(m.target, m.restB.skeleton),
    'retarget.skeleton',
  )
  const sources = new Set<string>(),
    targets = new Set<string>()
  for (const p of m.pairs) {
    joint.get(p.source, m.source)
    joint.get(p.target, m.target)
    check(!sources.has(p.source) && !targets.has(p.target), 'retarget.duplicate', p.source, p.target)
    check(p.ratio > 0 && Number.isFinite(p.ratio), 'retarget.ratio', p.source)
    quat.inverse(p.axis)
    sources.add(p.source)
    targets.add(p.target)
  }
  return m
}
/** Bind source and target joint keys one to one using their respective rest poses. */
function map(source: Skeleton, target: Skeleton, pairs: Table<string>): Mapping {
  return validate({
    source,
    target,
    pairs: Object.entries(pairs).map(([source, target]) => ({
      source,
      target,
      axis: quat.identity(),
      ratio: 1,
    })),
    restA: pose.rest(source),
    restB: pose.rest(target),
  })
}
/** Propose role and name matches. Ambiguous or missing matches leave the mapping unresolved. */
function autoMap(roles: readonly string[], names: readonly string[], a: Skeleton, b: Skeleton) {
  const candidates = [
    ...roles.map((role) => ({ role, source: joint.byRole(role, a), target: joint.byRole(role, b) })),
    ...names.map((role) => ({ role, source: joint.byName(role, a), target: joint.byName(role, b) })),
  ]
  const unresolved = candidates.filter((c) => c.source.length !== 1 || c.target.length !== 1)
  const pairs = candidates.filter((c) => !unresolved.includes(c)).map((c) => [c.source[0], c.target[0]])
  check(new Set(pairs.map((p) => p[0])).size === pairs.length, 'retarget.duplicate')
  return {
    candidates,
    unresolved,
    mapping: unresolved.length ? null : map(a, b, Object.fromEntries(pairs)),
  }
}
/** Assign unit basis rotations to explicitly mapped source joints. */
function alignAxes(bases: Table<Quat>, m: Mapping) {
  for (const key of Object.keys(bases))
    check(
      m.pairs.some((p) => p.source === key),
      'retarget.unmapped',
      key,
    )
  return validate({
    ...m,
    pairs: m.pairs.map((p) => (Object.hasOwn(bases, p.source) ? { ...p, axis: bases[p.source] } : p)),
  })
}
/** Scale selected source displacements by a positive target proportion. */
function scaleTranslation(ratio: number, keys: readonly string[], m: Mapping) {
  check(
    keys.every((k) => m.pairs.some((p) => p.source === k)),
    'retarget.unmapped',
  )
  return validate({ ...m, pairs: m.pairs.map((p) => (keys.includes(p.source) ? { ...p, ratio } : p)) })
}
/** List unmapped source and target joints separately. */
function report(m: Mapping) {
  return {
    unmappedSource: m.source.keys.filter((k) => !m.pairs.some((p) => p.source === k)),
    unmappedTarget: m.target.keys.filter((k) => !m.pairs.some((p) => p.target === k)),
  }
}
/** Create hard position goals for disjoint target limbs with three keys each. */
function preserveContact(anchors: readonly Anchor[], m: Mapping) {
  const used = new Set<string>()
  return anchors.map((a, i) => {
    check(
      a.chain.length === 3 &&
        a.chain.every((k, j) => !j || joint.parent(k, m.target) === a.chain[j - 1]),
      'retarget.chain',
      i,
    )
    for (const k of a.chain.slice(0, 2)) {
      check(!used.has(k), 'retarget.sharedJoint', k)
      used.add(k)
    }
    return constraint.hard(constraint.position('anchor' + i, kinematics.endEffector(a.chain), a.goal))
  })
}
/** Transfer local changes between reference poses and report unreachable target contacts. */
function transfer(m: Mapping, input: LocalPose, anchors: readonly Anchor[] = []) {
  validate(m)
  check(skeleton.same(input.skeleton, m.source), 'retarget.skeleton')
  const change = pose.delta(m.restA, input)
  const locals = { ...pose.delta(m.restB, m.restB).locals }
  for (const { source, target, axis, ratio } of m.pairs) {
    const x = change.locals[source],
      v = quat.rotateVector(axis, x.translation)
    locals[target] = {
      translation: [ratio * v[0], ratio * v[1], ratio * v[2]],
      scale: x.scale,
      rotation: quat.multiply(quat.multiply(axis, x.rotation), quat.inverse(axis)),
    }
  }
  let value = pose.add({ kind: 'delta', skeleton: m.target, locals }, 1, m.restB)
  const rules = preserveContact(anchors, m)
  for (const a of anchors) value = kinematics.reach(a.chain, a.goal, a.pole, 'clamp', value).value
  const frames = pose.forward(value).globals
  const residuals = rules.map((rule) => constraint.residual({ frames, values: {} }, rule))
  return { value, loss: report(m), residuals, publishable: residuals.every((r) => r.satisfied) }
}
/** Match target chain joints to source segments by normalized rest arc length. */
function chainMap(a: readonly string[], b: readonly string[], m: Mapping) {
  function parameters(keys: readonly string[], s: Skeleton) {
    check(keys.length >= 2, 'retarget.chain')
    let total = 0
    const distances = keys.map((k, i) => {
      const j = joint.get(k, s)
      if (i) {
        check(j.parent === keys[i - 1], 'retarget.chain', k)
        total += Math.hypot(...j.rest.translation)
      }
      return total
    })
    check(total > 0, 'retarget.length')
    return distances.map((d) => d / total)
  }
  const from = parameters(a, m.source)
  return parameters(b, m.target).map((u, i) => {
    const end = Math.max(
        1,
        from.findIndex((x) => x >= u),
      ),
      start = end - 1
    check(from[end] > from[start], 'retarget.length')
    return {
      target: b[i],
      from: a[start],
      to: a[end],
      weight: (u - from[start]) / (from[end] - from[start]),
    }
  })
}
/** Transform local changes relative to each rig's own reference. */
export const retarget = {
  /** Bind source and target joint keys one to one using their respective rest poses. */
  map,
  /** Propose role and name matches. Ambiguous or missing matches leave the mapping unresolved. */
  autoMap,
  /** Assign unit basis rotations to explicitly mapped source joints. */
  alignAxes,
  /** Check skeleton revisions, unique correspondence, rotation bases and positive length ratios. */
  validate,
  /** Scale selected source displacements by a positive target proportion. */
  scaleTranslation,
  /** List unmapped source and target joints separately. */
  report,
  /** Transfer local changes between reference poses and report unreachable target contacts. */
  pose: transfer,
  /** Create hard position goals for disjoint target limbs with three keys each. */
  preserveContact,
  /** Match target chain joints to source segments by normalized rest arc length. */
  chainMap,
  /** Set explicit source and target reference poses for a mapping. */
  alignRest: (m: Mapping, restA: LocalPose, restB: LocalPose) => validate({ ...m, restA, restB }),
  /** Split an angle across local joint axes using nonnegative shares summing to one. */
  distributeTwist: (angle: number, axis: Vec3, shares: Table<number>, l: LocalPose) => {
    check(
      Object.values(shares).every((x) => x >= 0) &&
        Math.abs(Object.values(shares).reduce((x, y) => x + y, 0) - 1) < 1e-8,
      'retarget.twist',
    )
    for (const [k, w] of Object.entries(shares)) {
      const t = pose.get(k, l)
      l = pose.set(
        k,
        { ...t, rotation: quat.multiply(t.rotation, quat.fromAxisAngle(axis, w * angle)) },
        l,
      )
    }
    return l
  },
  /** Transfer one motion sample while retaining its timing and other caller metadata. */
  motion: <T extends { value: LocalPose }>(m: Mapping, sample: T, anchors: readonly Anchor[] = []) => ({
    ...sample,
    ...transfer(m, sample.value, anchors),
  }),
  /** Transfer an ordered frame sequence without changing timestamps or event keys. */
  clip: <T extends { time: number; value: LocalPose }>(m: Mapping, frames: readonly T[]) =>
    frames.map((f, i) => {
      check(
        Number.isFinite(f.time) && f.time >= 0 && (!i || f.time > frames[i - 1].time),
        'retarget.time',
        i,
      )
      return { ...f, ...transfer(m, f.value) }
    }),
}
