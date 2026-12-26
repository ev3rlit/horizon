import type { Frame } from './page'
import type { Mask } from './masks'
import { cadence, type Evidence } from './evidence'
import type { Values } from './read'
import { route } from './route'

export function distribution(samples: number[]) {
  if (!samples.length || !samples.every(Number.isFinite)) throw Error('Invalid or absent samples')
  const values = [...samples].sort((a, b) => a - b)
  const q = (at: number) => values[Math.ceil(at * values.length) - 1]
  return {
    n: values.length,
    min: values[0],
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    max: values[values.length - 1],
  }
}

export type Cost = Omit<Frame, 'shot'>
export function cost(rows: Cost[]) {
  const rates = cadence(rows)
  const frames = rows.slice(route.warm)
  const halves = [0, 120].map(
    (start) => frames.slice(start, start + 120).filter((r) => r.timing?.gpu != null).length,
  )
  const missing: Record<string, number> = {}
  const ms: number[] = []
  const passes = new Map<string, number[]>()
  const sent = new Set<number>()
  let worst = -1,
    seq = -1
  for (const row of frames) {
    const t = row.timing
    if (!t) throw Error('Capture passed as timing')
    if (t.gpu === null) {
      if (!t.missing) throw Error('Unclassified missing frame')
      missing[t.missing] = (missing[t.missing] ?? 0) + 1
      continue
    }
    const [id] = t.submissions
    if (
      t.submissions.length !== 1 ||
      sent.has(id) ||
      t.missing ||
      !(t.gpu > 0 && t.gpu <= row.idleMs + 0.35)
    )
      throw Error('Invalid measurement ' + row.seq)
    sent.add(id)
    ms.push(t.gpu)
    if (t.gpu > worst) {
      worst = t.gpu
      seq = row.seq
    }
    for (const p of t.passes) {
      if (p.milliseconds === null) continue
      if (!passes.has(p.label)) passes.set(p.label, [])
      passes.get(p.label)!.push(p.milliseconds)
    }
  }
  const passTimes = Array.from(passes, ([label, times]) => ({ label, ...distribution(times) })).sort(
    (a, b) => b.p95 - a.p95,
  )
  const series = (key: 'prepareMs' | 'submitMs' | 'idleMs' | 'requestMs' | 'interval') =>
    distribution(frames.map((r) => r[key]))
  return {
    pass: rates.pass && halves.every((k) => k >= 114),
    rates,
    halves,
    missing,
    gpu: ms.length ? distribution(ms) : null,
    worst: seq,
    prepare: series('prepareMs'),
    submit: series('submitMs'),
    idle: series('idleMs'),
    request: series('requestMs'),
    interval: series('interval'),
    upload: distribution(frames.map((r) => r.timing!.upload)),
    peakBytes: Math.max(...rows.map((r) => r.bytes)),
    passTimes,
  }
}
export type CostSummary = ReturnType<typeof cost>

export type Capture = Evidence & { values: Values }
export function quality(rows: Capture[], reference: Capture[], masks: Mask[]) {
  if ([rows, reference, masks].some((s) => s.length !== route.frames)) throw Error('Incomplete capture')
  const reveal: number[][] = [[], [], []],
    edges: number[] = [],
    still: number[][][] = [[], []]
  for (const [i, row] of rows.entries()) {
    const m = masks[i],
      ref = reference[i]
    if (row.seq !== i + route.warm || m.seq !== row.seq || ref.seq !== row.seq)
      throw Error('Frame mismatch')
    for (const key of ['still', 'edges', 'reveals'] as const) {
      const set = row.values[key],
        target = ref.values[key]
      if (
        set.length !== m[key].length ||
        target.length !== set.length ||
        !set.every(Number.isFinite) ||
        !target.every(Number.isFinite)
      )
        throw Error('Different samples at ' + m.seq)
      set.forEach((v, j) => {
        if (key === 'still') {
          const list = still[i < 60 ? 0 : 1]
          ;(list[j] ??= []).push(v)
        } else {
          const errors = key === 'edges' ? edges : reveal[m.reveals[j][2]]
          errors.push(Math.abs(v - target[j]))
        }
      })
    }
  }
  const mean = (values: number[]) => values.reduce((n, v) => n + v, 0) / values.length
  function deviation(values: number[]) {
    if (values.length !== 60) throw Error('Incomplete still pixel')
    const center = mean(values)
    return Math.sqrt(mean(values.map((v) => (v - center) ** 2)))
  }
  const sd = still.map((period) => period.map(deviation))
  return {
    deviation: mean(sd.flat()),
    periods: sd.map(mean),
    revealed: distribution(reveal.flat()),
    byAge: reveal.map(distribution),
    edges: distribution(edges),
  }
}
