/** Language-tagged visemes, independent expression channels and jaw ownership. @module */
import { quat, type Vec3 } from 'everlight-engine/spatial'
import { domain, reject, sub, unit, type Vector } from 'everlight-engine/geometry'
import { curve, type Curve } from 'everlight-engine/curves'
import { pose, type LocalPose } from '@everlight/pose'
import { deform, type Target } from '@everlight/deformation'

export type FaceLayer = Readonly<Record<string, number>>
export type FaceFrame = Readonly<{ values: FaceLayer; saturation: FaceLayer }>
export type ChannelBinding = Readonly<{
  channel: string
  kind: 'morph' | 'joint'
  key: string
  strength?: number
}>
export type FaceSpec = Readonly<{
  profile: string
  channels: readonly string[]
  bindings: readonly ChannelBinding[]
}>
export type VisemeMap = Readonly<{
  language: string
  table: Readonly<Record<string, string>>
  revision: string
}>
export type Cue = Readonly<{
  phoneme: string
  start: number
  end: number
  amount: number
  confidence: number
}>
export type Jaw = Readonly<{ base: LocalPose; joint: string; axis: Vec3; angle: number }>
function ratio(n: number) {
  if (!Number.isFinite(n) || n < 0 || n > 1) reject('face.ratio')
  return n
}
/** Bind face channels to unique joint and morph owners. */
function define(
  profile: string,
  channels: readonly string[],
  bindings: readonly ChannelBinding[],
): FaceSpec {
  domain(channels)
  if (!profile || !channels.length) reject('face.profile')
  const owners = new Set<string>()
  for (const b of bindings) {
    if (
      !b.key ||
      !channels.includes(b.channel) ||
      !['joint', 'morph'].includes(b.kind) ||
      !Number.isFinite(b.strength ?? 1)
    )
      reject('face.binding', b.channel)
    const target = b.kind + '/' + b.key
    if (owners.has(target)) reject('face.owner', b.key)
    owners.add(target)
  }
  return { profile, channels: [...channels], bindings: bindings.map((b) => ({ ...b })) }
}
/** Set unilateral or bilateral action-unit intensity within the unit interval. */
function actionUnit(au: string, side: 'L' | 'R' | 'both', strength: number): FaceLayer {
  if (!au || !['L', 'R', 'both'].includes(side)) reject('face.channel')
  return Object.fromEntries(
    (side === 'both' ? ['L', 'R'] : [side]).map((s) => [au + '.' + s, ratio(strength)]),
  )
}
/** Scale a preset by a bounded blend weight. */
function expression(preset: FaceLayer, weight: number): FaceLayer {
  return Object.fromEntries(Object.entries(preset).map(([k, v]) => [k, ratio(v) * ratio(weight)]))
}
/** Set a named mouth shape to a bounded intensity. */
function viseme(label: string, amount: number): FaceLayer {
  if (!label) reject('face.viseme')
  return { [label]: ratio(amount) }
}
/** Associate phonemes with visemes in a versioned language table. */
function phonemeMap(
  language: string,
  table: Readonly<Record<string, string>>,
  revision = '1',
): VisemeMap {
  if (!language || !revision || Object.entries(table).some(([k, v]) => !k || !v)) reject('face.language')
  return { language, table: { ...table }, revision }
}
/** Resolve half-open cue intervals against a language clock and confidence scores. */
function lipSync(
  cues: readonly Cue[],
  map: VisemeMap,
  clock: { language: string; seconds: number; lead?: number; unknown?: 'skip' | 'reject' },
): FaceLayer {
  const t = clock.seconds + (clock.lead ?? 0)
  if (!Number.isFinite(t) || map.language !== clock.language) reject('face.clock')
  const values = new Map<string, number>()
  for (const [i, c] of cues.entries()) {
    if (!Number.isFinite(c.start) || !Number.isFinite(c.end) || c.start >= c.end) reject('face.cue', i)
    const amount = ratio(c.amount) * ratio(c.confidence)
    if (!Object.hasOwn(map.table, c.phoneme)) {
      if (clock.unknown === 'skip') continue
      reject('face.phoneme', i)
    }
    const label = map.table[c.phoneme]
    if (t >= c.start && t < c.end) values.set(label, Math.max(values.get(label) ?? 0, amount))
  }
  return Object.fromEntries(values)
}
/** Create a single local jaw rotation patch relative to the base pose. */
function jaw(hinge: Jaw, open: number) {
  const { base, joint, axis, angle } = hinge
  const q = quat.multiply(pose.get(joint, base).rotation, quat.fromAxisAngle(axis, angle * ratio(open)))
  return pose.patchOf(base.skeleton, { [joint]: { rotation: q } })
}
/** Aim each eye toward a common target within its angular range. */
function gaze(
  target: Vector,
  eyes: Readonly<Record<string, { origin: Vec3; forward: Vec3; maxAngle: number }>>,
) {
  return Object.fromEntries(
    Object.entries(eyes).map(([k, e]) => {
      const look = unit(sub(target, e.origin))
      const q = quat.fromTo(e.forward, [look[0], look[1], look[2]])
      const angle = quat.angle(quat.identity(), q)
      if (!Number.isFinite(e.maxAngle) || e.maxAngle < 0) reject('face.angle', k)
      return [k, angle > e.maxAngle ? quat.slerp(quat.identity(), q, e.maxAngle / angle) : q]
    }),
  )
}
/** Generate a seeded bilateral blink on a periodic clock. */
function blink(seed: number, profile: { time: number; period: number; duration: number }): FaceLayer {
  const { time, period, duration } = profile
  if (
    !Number.isInteger(seed) ||
    !Number.isFinite(time) ||
    !(duration > 0 && duration < period && Number.isFinite(period))
  )
    reject('face.blink')
  const phase = (Math.imul(seed, 1664525) >>> 0) / 4294967296
  const u = ((((time + phase * period) % period) + period) % period) / duration
  return actionUnit('blink', 'both', Math.max(0, 1 - Math.abs(u * 2 - 1)))
}
/** Limit eye channel motion by elapsed time after a hold interval. */
function saccade(
  target: FaceLayer,
  limits: { from: FaceLayer; elapsed: number; speed: number; hold: number },
): FaceLayer {
  const { elapsed, speed, hold, from } = limits
  if (![elapsed, speed, hold].every((v) => Number.isFinite(v) && v >= 0)) reject('face.time')
  const distance = Math.max(0, elapsed - hold) * speed
  return Object.fromEntries(
    Object.entries(target).map(([k, v]) => [
      k,
      Math.max(ratio(from[k]) - distance, Math.min(from[k] + distance, ratio(v))),
    ]),
  )
}
/** Sample pupil size from light intensity and require a unit-range result. */
function pupil(light: number, response: Curve) {
  return ratio(curve.sample(response, light))
}
/** Add per-channel offsets without exceeding facial limits. */
function asymmetry(offsets: FaceLayer, layer: FaceLayer): FaceLayer {
  return {
    ...layer,
    ...Object.fromEntries(Object.entries(offsets).map(([k, v]) => [k, ratio(layer[k] + v)])),
  }
}
/** Mix equal-priority layers under masks and report saturation. */
function blend(
  priority: readonly number[],
  masks: readonly FaceLayer[],
  layers: readonly FaceLayer[],
): FaceFrame {
  if (
    layers.length !== priority.length ||
    layers.length !== masks.length ||
    !priority.every(Number.isFinite)
  )
    reject('face.layers')
  const channels = new Map<string, { priority: number; sum: number }>()
  for (const [i, layer] of layers.entries())
    for (const [k, v] of Object.entries(layer)) {
      const w = Object.hasOwn(masks[i], k) ? ratio(masks[i][k]) : 0
      if (!w) continue
      const prior = channels.get(k),
        sum = ratio(v) * w
      if (!prior || prior.priority < priority[i]) channels.set(k, { priority: priority[i], sum })
      else if (prior.priority === priority[i]) prior.sum += sum
    }
  return {
    values: Object.fromEntries([...channels].map(([k, v]) => [k, Math.min(v.sum, 1)])),
    saturation: Object.fromEntries(
      [...channels].filter(([, v]) => v.sum > 1).map(([k, v]) => [k, v.sum - 1]),
    ),
  }
}
/** Combine authored emotion presets and saturate overlapping channels. */
function emotion(mapping: Readonly<Record<string, FaceLayer>>, params: FaceLayer): FaceLayer {
  const layers = Object.entries(params).map(([k, w]) => {
    if (!Object.hasOwn(mapping, k)) reject('face.preset', k)
    return expression(mapping[k], w)
  })
  return blend(
    layers.map(() => 0),
    layers.map((l) => Object.fromEntries(Object.keys(l).map((k) => [k, 1]))),
    layers,
  ).values
}
/** Drive unique correction shapes by the product of their controls. */
function corrective(driver: readonly string[], shapes: readonly Target[], frame: FaceFrame) {
  const amount = domain(driver).reduce((v, k) => v * ratio(frame.values[k]), 1)
  domain(shapes.map((t) => t.key))
  return { shapes, coefficients: shapes.map(() => amount) }
}
/** Map channels to distinct outputs and report dropped inputs. */
function retarget(map: Readonly<Record<string, string>>, frame: FaceFrame) {
  domain(Object.values(map))
  const keys = Object.keys(frame.values)
  const remap = (values: FaceLayer) =>
    Object.fromEntries(
      Object.entries(values)
        .filter(([k]) => Object.hasOwn(map, k))
        .map(([k, v]) => [map[k], v]),
    )
  return {
    value: { values: remap(frame.values), saturation: remap(frame.saturation) },
    lost: keys.filter((k) => !Object.hasOwn(map, k)),
  }
}
/** Resolve named outputs once. A jaw is a pose patch, never a second translation of the lip mesh. */
function apply(
  spec: FaceSpec,
  frame: FaceFrame,
  targets: readonly Target[],
  hinges: Readonly<Record<string, Jaw>>,
) {
  const morphs = new Map<string, number>(),
    patches = new Map<string, ReturnType<typeof jaw>>()
  for (const b of spec.bindings) {
    const amount =
      (Object.hasOwn(frame.values, b.channel) ? ratio(frame.values[b.channel]) : 0) * (b.strength ?? 1)
    if (b.kind === 'joint') {
      if (!Object.hasOwn(hinges, b.key) || hinges[b.key].joint !== b.key || patches.has(b.key))
        reject('face.owner', b.key)
      patches.set(b.key, jaw(hinges[b.key], amount))
    } else {
      if (!targets.some((t) => t.key === b.key) || morphs.has(b.key)) reject('face.target', b.key)
      morphs.set(b.key, amount)
    }
  }
  const coefficients = targets.map((t) => morphs.get(t.key) ?? 0)
  return {
    patches: Object.fromEntries(patches),
    coefficients,
    geometry: targets.length ? deform.morph(targets, coefficients, targets[0].geometry) : undefined,
  }
}
/** Compose facial controls and resolve joint and shape ownership. */
export const facial = {
  define,
  actionUnit,
  expression,
  emotion,
  viseme,
  phonemeMap,
  lipSync,
  jaw,
  gaze,
  blink,
  saccade,
  pupil,
  asymmetry,
  blend,
  corrective,
  retarget,
  apply,
}
