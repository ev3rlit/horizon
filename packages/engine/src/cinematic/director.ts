/** Authorized shot selection, linear transitions and explicit channel ownership.
 * @module
 */
import { valid, type Observation } from '../observation/index.js'
import { snapshot } from './data.js'
import { fail, ok, type Result } from './result.js'
export * from './director/control.js'

export interface Shot {
  id: string
  field: string
  /** Public field carrying an optional readiness flag for this camera. */
  ready?: string
  pages?: readonly string[]
  zoom?: number
}
export type ShotRules = {
  shots: readonly Shot[]
  safe: string
  fixed?: string
  holdTicks?: number
  stableTicks?: number
  margin?: number
}
export type Choice = Readonly<{
  id: string
  since: number
  at: number
  scope: string
  generation: number
  revision: number
  contender?: string
  streak: number
  score: number
  zoom: number
  pages: readonly string[]
  reason: 'edit' | 'hold' | 'score' | 'lost'
}>
function score(v: unknown): number | undefined {
  if (typeof v === 'number') return v >= 0 && v <= 100 ? v : undefined
  if (!v || typeof v !== 'object') return
  const { event, coverage, framing } = v as Record<string, number>
  if ([event, coverage, framing].every((x) => typeof x === 'number' && x >= 0 && x <= 1))
    return 50 * event + 30 * coverage + 20 * framing
}

/** Evaluate exactly one authorized producer tick. Candidate dwell is reset across gaps and revisions. */
export function choose(observation: Observation, rules: ShotRules, previous?: Choice): Result<Choice> {
  if (!valid(observation)) return fail('authority')
  const { shots, safe, fixed, holdTicks = 45, stableTicks = 6, margin = 10 } = rules
  if (
    !safe ||
    !Number.isSafeInteger(holdTicks) ||
    holdTicks < 0 ||
    !Number.isSafeInteger(stableTicks) ||
    stableTicks < 1 ||
    !Number.isFinite(margin) ||
    margin < 0
  )
    return fail('range')
  if (new Set(shots.map((s) => s.id)).size !== shots.length) return fail('duplicate')
  const { at, scope, generation, revision, values } = observation
  const prior =
    previous?.scope === scope && previous.generation === generation && previous.revision === revision
      ? previous
      : undefined
  if (prior && at <= prior.at) return fail('stale')
  const candidates = shots.flatMap((shot) => {
    if (
      !Object.hasOwn(values, shot.field) ||
      (shot.ready !== undefined && (!Object.hasOwn(values, shot.ready) || values[shot.ready] !== true))
    )
      return []
    const n = score(values[shot.field])
    return n === undefined ? [] : [{ shot, score: n }]
  })
  const current = candidates.find((c) => c.shot.id === prior?.id)
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b === current) - Number(a === current) ||
      (a.shot.id < b.shot.id ? -1 : 1),
  )
  let next = fixed === undefined ? candidates[0] : candidates.find((c) => c.shot.id === fixed)
  let reason: Choice['reason'] = fixed === undefined ? 'score' : 'edit'
  let contender: string | undefined,
    streak = 0
  if (!next || (fixed === undefined && prior && prior.id !== safe && !current)) {
    reason = 'lost'
    next = candidates.find((c) => c.shot.id === safe) ?? { shot: { id: safe, field: '' }, score: 0 }
  } else if (fixed === undefined && current && prior && next !== current) {
    if (next.score - current.score >= margin) {
      contender = next.shot.id
      streak = prior.contender === contender && prior.at === at - 1 ? prior.streak + 1 : 1
    }
    if (streak < stableTicks || at - prior.since < holdTicks) {
      next = current
      reason = 'hold'
    } else {
      contender = undefined
      streak = 0
    }
  }
  const { id, zoom = 1, pages = [] } = next.shot
  if (!Number.isFinite(zoom) || zoom <= 0) return fail('range')
  return ok(
    Object.freeze({
      id,
      since: id === prior?.id ? prior.since : at,
      at,
      scope,
      generation,
      revision,
      contender,
      streak,
      score: next.score,
      zoom,
      pages: Object.freeze([...pages]),
      reason,
    }),
  )
}

export type TransitionKind = 'cut' | 'blend' | 'dissolve' | 'fade'
export type Transition = Readonly<{ linear: number[]; views: number; reset: boolean; weight: number }>

/** Composite linear channels. A pose blend uses the already solved single view, never a second image. */
export function transition(
  kind: TransitionKind,
  a: readonly number[],
  b: readonly number[] | undefined,
  weight: number,
): Result<Transition> {
  if (!(weight >= 0 && weight <= 1) || !a.length || !a.every(Number.isFinite)) return fail('range')
  if (kind === 'blend') return ok({ linear: [...a], views: 1, reset: false, weight })
  if (kind === 'fade' && !b) b = a.map(() => 0)
  if (!b) return fail('notReady')
  if (b.length !== a.length || !b.every(Number.isFinite)) return fail('range')
  if (kind === 'cut') return ok({ linear: [...b], views: 1, reset: true, weight: 1 })
  const target = b
  return ok({
    linear: a.map((v, i) => v * (1 - weight) + target[i] * weight),
    views: kind === 'fade' ? 1 : 2,
    reset: false,
    weight,
  })
}

export type Cue = Readonly<{
  id: string
  span: readonly [number, number]
  text: string
  speaker: string
  lookAt: string
  prop: string
  /** Mouth openings at absolute audio sample indices. */
  mouth: readonly (readonly [number, number])[]
}>
/** Evaluate the same speech cursor for pose, prop and subtitle. Reading it has no audio effect. */
export function performanceAt(cue: Cue, sample: number) {
  if (sample < cue.span[0] || sample >= cue.span[1]) return undefined
  const keys = cue.mouth
  const i = keys.findLastIndex(([t]) => t <= sample)
  let mouth = 0
  if (i >= 0) {
    const [at, value] = keys[i],
      next = keys[i + 1]
    mouth = next ? value + ((next[1] - value) * (sample - at)) / (next[0] - at) : value
  }
  return {
    id: cue.id,
    offset: sample - cue.span[0],
    mouth,
    lookAt: cue.lookAt,
    speaker: cue.speaker,
    prop: cue.prop,
    subtitle: cue.text,
  }
}

/** Deliver each cue occurrence at most once. Only notReady and notSubmitted prove non-delivery. */
export function listener() {
  type Delivery = { content: string; status: 'pending' | 'uncertain' | 'played' }
  const deliveries = new Map<string, Delivery>()
  return (cue: Cue, occurrence: string, deliver: (cue: Cue) => Result<void>): Result<boolean> => {
    let voice: Cue
    try {
      voice = snapshot(cue)
    } catch {
      return fail('schema')
    }
    const k = JSON.stringify([voice.id, occurrence])
    const content = JSON.stringify(voice)
    const prior = deliveries.get(k)
    if (prior) {
      if (prior.content !== content) return fail('conflict')
      return prior.status === 'played' ? ok(false) : fail(prior.status)
    }
    const entry: Delivery = { content, status: 'pending' }
    deliveries.set(k, entry)
    try {
      const sent = deliver(voice)
      if (!sent.ok) {
        if (sent.error.code === 'cine.notReady' || sent.error.code === 'cine.notSubmitted')
          deliveries.delete(k)
        else entry.status = 'uncertain'
        return sent
      }
      entry.status = 'played'
      return ok(true)
    } catch {
      entry.status = 'uncertain'
      return fail('uncertain')
    }
  }
}
