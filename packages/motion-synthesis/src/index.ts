/** Deterministic motion planning, phase-compatible interpolation and provider arbitration. @module */
export type Edge = Readonly<{ from: string; to: string; key: string; cost: number; duration: number }>
export type Candidate = Readonly<{ id: string; cost: number; violations: readonly string[] }>
type Point = {
  key: string
  feature: readonly number[]
  phase: number
  locks: readonly string[]
  velocity: number
}
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
function build(edges: readonly Edge[]) {
  const keys = new Set<string>()
  return Object.freeze(
    edges
      .map((e) => {
        if (
          !e.key ||
          keys.has(e.key) ||
          !e.from ||
          !e.to ||
          !(e.duration > 0 && e.cost >= 0 && Number.isFinite(e.cost + e.duration))
        )
          throw RangeError('graph.edge')
        keys.add(e.key)
        return Object.freeze({ ...e })
      })
      .sort((a, b) => order(a.key, b.key)),
  )
}
function plan(
  graph: readonly Edge[],
  start: string,
  goal: string,
  horizon: number,
  budget: number,
  blocked: readonly string[] = [],
) {
  if (!(horizon >= 0 && Number.isFinite(horizon) && Number.isSafeInteger(budget) && budget > 0))
    throw RangeError('graph.limit')
  const edges = build(graph),
    queue = [{ at: start, cost: 0, duration: 0, path: [] as string[], visited: [start] }]
  const banned = new Set(blocked)
  while (queue.length) {
    if (--budget < 0) throw RangeError('graph.budget')
    queue.sort((a, b) => a.cost - b.cost || order(JSON.stringify(a.path), JSON.stringify(b.path)))
    const p = queue.shift()!
    if (p.at === goal) return { cost: p.cost, duration: p.duration, path: p.path }
    for (const e of edges)
      if (
        e.from === p.at &&
        !banned.has(e.key) &&
        p.duration + e.duration <= horizon &&
        !p.visited.includes(e.to)
      ) {
        queue.push({
          at: e.to,
          cost: p.cost + e.cost,
          duration: p.duration + e.duration,
          path: [...p.path, e.key],
          visited: [...p.visited, e.to],
        })
      }
  }
  throw RangeError('graph.noRoute')
}
function fit(samples: readonly Point[]) {
  if (
    !samples.length ||
    !samples[0].feature.length ||
    samples.some(
      (s) =>
        s.feature.length !== samples[0].feature.length ||
        ![s.phase, s.velocity, ...s.feature].every(Number.isFinite) ||
        s.phase < 0 ||
        s.phase >= 1,
    )
  )
    throw RangeError('motionField.dimension')
  return samples
    .map((s) => ({ ...s, feature: [...s.feature], locks: [...s.locks].sort() }))
    .sort((a, b) => order(a.key, b.key))
}
function sample(query: readonly number[], field: readonly Point[]) {
  const rows = fit(field)
  if (query.length !== rows[0].feature.length || !query.every(Number.isFinite))
    throw RangeError('motionField.query')
  if (
    rows.some(
      (p) => p.phase !== rows[0].phase || JSON.stringify(p.locks) !== JSON.stringify(rows[0].locks),
    )
  )
    throw RangeError('motionField.incompatible')
  const d = rows.map((s) => Math.hypot(...s.feature.map((v, i) => query[i] - v)))
  const exact = d.indexOf(0)
  if (exact >= 0) return rows[exact].velocity
  const sum = d.reduce((s, x) => s + 1 / x, 0)
  return rows.reduce((s, r, i) => s + r.velocity / d[i], 0) / sum
}
function choose(candidates: readonly Candidate[], previous?: string, switchCost = 0) {
  if (
    !(switchCost >= 0 && Number.isFinite(switchCost)) ||
    new Set(candidates.map((c) => c.id)).size !== candidates.length ||
    candidates.some((c) => !Number.isFinite(c.cost))
  )
    throw RangeError('motion.candidate')
  const ranked = candidates
    .filter((c) => !c.violations.length)
    .map((c) => ({ ...c, total: c.cost + (previous && c.id !== previous ? switchCost : 0) }))
    .sort((a, b) => a.total - b.total || order(a.id, b.id))
  if (!ranked.length) throw RangeError('motion.unsatisfied')
  return { chosen: ranked[0], ranked, rejected: candidates.filter((c) => c.violations.length) }
}
type Goal = { key: string; value: number }
export const intent = {
  /** Retain preferred goals separately and enumerate incompatible required targets. */
  combine(required: readonly Goal[], preferred: readonly Goal[]) {
    const conflicts = required.filter((r) =>
      required.some((g) => g.key === r.key && g.value !== r.value),
    )
    return { required, preferred, conflicts }
  },
}
export const motionGraph = {
  /** Reject duplicate transitions and order positive-duration edges by key. */
  build,
  /** Select the cheapest feasible route under duration, exclusion and expansion limits. */
  plan,
}
export const motionField = {
  /** Validate and sort samples in one motion feature space. */
  fit,
  /** Interpolate velocity only across samples sharing phase and contact locks. */
  sample,
}
export const motion = {
  /** Reject mandatory violations before comparing cost and continuity. */
  choose,
  /** Collect candidate proposals from the explicitly supplied providers. */
  generate: <I, O>(providers: readonly ((i: I, o: O) => Candidate[])[], intent: I, observation: O) =>
    providers.flatMap((p) => p(intent, observation)),
}
