import { distribution, type Cost } from './stats'
import { route } from './route'

type Interval = { label: string; begin: number; end: number; milliseconds: number | null }

/** Union over complete pass intervals and a diagnostic of how the last completed
 * timestamp advances. Neither the pass duration nor the gap measures isolated work. */
export function intervals(passes: readonly Interval[]) {
  const observed = passes.filter((p) => p.milliseconds !== null)
  if (!observed.length) throw Error('Missing pass times')
  const times = new Map<number, { start: number; end: string[] }>()
  function event(at: number) {
    if (!times.has(at)) times.set(at, { start: 0, end: [] })
    return times.get(at)!
  }
  for (const p of observed) {
    if (
      !Number.isFinite(p.begin + p.end + p.milliseconds!) ||
      p.begin < 0 ||
      p.end < p.begin ||
      Math.abs(p.end - p.begin - p.milliseconds!) > 1e-6
    )
      throw Error('Invalid interval ' + p.label)
    event(p.begin).start++
    event(p.end).end.push(p.label)
  }
  let active = 0,
    previous = 0,
    union = 0,
    overlap = 0,
    since = 0
  const gaps = new Map<string, number>()
  for (const [now, e] of [...times].sort(([a], [b]) => a - b)) {
    if (active > 0) {
      union += now - previous
      since += now - previous
      if (active > 1) overlap += now - previous
    }
    active += e.start - e.end.length
    if (e.end.length) {
      const label = e.end.every((v) => v === e.end[0]) ? e.end[0] : '(simultaneous)'
      gaps.set(label, (gaps.get(label) ?? 0) + since)
      since = 0
    }
    previous = now
  }
  return { union, overlap, gaps }
}

export function breakdown(rows: Cost[]) {
  const usable = rows.filter((r) => r.seq >= route.warm && r.timing?.gpu != null)
  if (!usable.length) throw Error('Missing submissions')
  const frames = usable.map(({ seq, timing }) => {
    const { union, overlap, gaps } = intervals(timing!.passes)
    if (Math.abs(timing!.gpu! - union) > 1e-6) throw Error('Inconsistent union at ' + seq)
    return { seq, union, overlap, gaps }
  })
  const threshold = distribution(frames.map((v) => v.union)).p95
  const slow = frames.filter((f) => f.union >= threshold)
  const labels = new Set(frames.flatMap((f) => [...f.gaps.keys()]))
  const details = [...labels]
    .map((label) => {
      const samples = frames.map((r) => r.gaps.get(label) ?? 0)
      const sum = slow.reduce((total, f) => total + (f.gaps.get(label) ?? 0), 0)
      return { label, slowMean: sum / slow.length, ...distribution(samples) }
    })
    .sort((a, b) => b.slowMean - a.slowMean)
  return {
    overlap: distribution(frames.map((r) => r.overlap)),
    gpu: distribution(frames.map((r) => r.union)),
    phases: [
      [60, 120],
      [120, 240],
      [240, 300],
    ].map(([begin, end]) =>
      distribution(frames.filter((r) => r.seq >= begin && r.seq < end).map((f) => f.union)),
    ),
    slow: slow.map((r) => r.seq),
    details,
  }
}
