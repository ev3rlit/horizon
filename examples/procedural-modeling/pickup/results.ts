import type { Request } from './edits'

export type Display = {
  input: Request
  revision: number
  frame: number
  started: number
  built: number
  done: number
  seen: number
  meshes: number
  handles: number
  bytes: number
}
export type EventRow = { at: number; value: number; trusted: boolean }
export type Round = { inputs: EventRow[]; display: Display[]; up: number; target: number }

export function percentile(values: number[], p = 0.95) {
  if (!values.length) throw Error('표시 구간의 측정값이 없습니다.')
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * p) - 1]
}
export function evaluateRound(r: Round) {
  const previews = r.display.filter((f) => f.input.preview)
  const detail = r.display.filter((f) => !f.input.preview)
  const final = detail.at(-1)
  if (!r.inputs.length || !final || !r.up || !previews.length) throw Error('Missing input or display')
  if (r.inputs.some((e, i) => !e.trusted || e.at < r.inputs[i - 1]?.at))
    throw Error('Missing pointer evidence')
  if (
    r.display.some(
      (f, i) =>
        !(f.input.at <= f.started && f.started <= f.built && f.built <= f.done && f.done <= f.seen) ||
        f.revision <= r.display[i - 1]?.revision,
    )
  )
    throw Error('Non-monotonic trace')
  if (
    final !== r.display.at(-1) ||
    detail.length !== 1 ||
    r.up !== final.input.at ||
    final.input.values.bedLength !== r.target ||
    r.inputs.at(-1)?.value !== r.target
  )
    throw Error('Wrong final state')
  const samples = previews.map((row) => row.seen - row.input.at)
  // Keep the upper bound for ALL events too. An older coalesced input is
  // acknowledged by the next visible version at least as new as that input.
  const inclusive = r.inputs.map((e) => {
    const row = r.display.find((f) => f.input.at >= e.at)
    if (!row) throw Error('Unacknowledged input')
    return row.seen - e.at
  })
  const start = r.inputs[0].at
  const count = new Set(
    previews
      .filter((f) => f.seen >= start && f.seen < start + 1000)
      .map((f) => f.input.values.bedLength),
  ).size
  return {
    inputs: r.inputs.length,
    shown: previews.length,
    firstSecond: count,
    duration: r.up - start,
    p95: percentile(samples),
    allP95: percentile(inclusive),
    release: final.seen - r.up,
    breakdown: {
      input: percentile(previews.map((f) => f.started - f.input.at)),
      build: percentile(previews.map((f) => f.built - f.started)),
      submit: percentile(previews.map((f) => f.done - f.built)),
      boundary: percentile(previews.map((f) => f.seen - f.done)),
    },
    handles: final.handles,
    bytes: final.bytes,
    meshes: final.meshes,
    bed: final.input.values.bedLength,
  }
}
export function summary(rounds: Round[]) {
  const stats = rounds.map(evaluateRound)
  const stable = stats.every(
    (s) => s.handles === stats[0].handles && s.bytes === stats[0].bytes && s.meshes === stats[0].meshes,
  )
  const verified =
    stats.length >= 3 &&
    stable &&
    stats.every(
      (s) =>
        s.duration >= 1000 &&
        s.p95 <= 100 &&
        s.allP95 <= 100 &&
        s.release <= 1000 &&
        s.firstSecond >= 10,
    )
  return { stats, stable, verified }
}
