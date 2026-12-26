import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { intervals } from './intervals'
import { route } from './route'
import { distribution } from './stats'

/** Attribute entire passes, never parts of a shader. Shared work is assigned to
 * its writer. These are overlapping intervals of activity, not marginal costs. */
export function priority(label: string) {
  if (/^geometry\./.test(label) || ['road.hit', 'toneMapping', 'present'].includes(label)) return 1
  if (/^terrain\.(draw|slopes\d+)$/.test(label)) return 2
  if (label === 'resolve.bilinear' || /^temporal\./.test(label)) return 3
  if (/^(atmosphere|lighting|shadow|cloud|volume|sky|terrain\.shadow\d+)\./.test(label)) return 4
  throw Error('Unclassified road pass ' + label)
}

type Timing = { gpu: number | null; passes: number[][] }
type Row = { seq: number; timing: Timing }
type RecordSet = {
  api: string
  labels: string[]
  runs: { data: { measures: Row[] } }[]
  summary: { valid: number; pass: boolean; gpu95: { median: number } }
}

export function groups(labels: string[], { gpu, passes }: Timing) {
  if (!(gpu && gpu > 0 && Number.isFinite(gpu))) throw Error('Missing device time')
  const parts = passes.flatMap((entry) => {
    const [id, start, end] = entry
    if (!labels[id] || ![1, 3].includes(entry.length)) throw Error('Invalid pass entry')
    const label = labels[id],
      owner = priority(label)
    if (entry.length === 1) return []
    return [{ owner, label, begin: start / 1e6, end: end / 1e6, milliseconds: (end - start) / 1e6 }]
  })
  const { union: total, gaps } = intervals(parts.map((p) => ({ ...p, label: String(p.owner) })))
  if (Math.abs(total - gpu) > 1e-6) throw Error('Different whole-frame time')
  const active = [1, 2, 3, 4].map((id) => {
    const list = parts.filter((p) => p.owner === id)
    return list.length ? intervals(list).union : 0
  })
  // Separate time until the next completion from activity spans. Leave ties
  // between different groups unassigned instead of picking a winner by order.
  const steps = ['1', '2', '3', '4', '(simultaneous)'].map((id) => gaps.get(id) ?? 0)
  if (Math.abs(steps.reduce((a, b) => a + b, 0) - total) > 1e-6) throw Error('Incomplete timeline')
  return [...active, total, ...steps]
}

export function groupCosts(file: string) {
  const record: RecordSet = JSON.parse(gunzipSync(readFileSync(file)).toString())
  if (record.api !== 'webgpu' || !record.summary?.pass || record.runs.length !== 5)
    throw Error('Expected a complete set of WebGPU trials')
  let valid = 0
  const runs = record.runs.map(({ data }) => {
    const rows = data.measures.filter((r) => r.seq >= route.warm && r.timing.gpu !== null)
    valid += rows.length
    const frames = rows.map((r) => groups(record.labels, r.timing))
    return frames[0].map((_, i) => distribution(frames.map((f) => f[i])))
  })
  const result = runs[0].map((_, i) => ({
    p50: distribution(runs.map((r) => r[i].p50)).p50,
    p95: distribution(runs.map((r) => r[i].p95)).p50,
  }))
  if (valid !== record.summary.valid || Math.abs(result[4].p95 - record.summary.gpu95.median) > 1e-6)
    throw Error('Summary differs from the measured frames')
  return result
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  for (const file of process.argv.slice(2)) {
    const times = groupCosts(file).map(({ p50, p95 }) => p50.toFixed(3) + '/' + p95.toFixed(3))
    console.log(file.split('/').at(-1), ...times.slice(0, 5), 'steps', ...times.slice(5))
  }
}
