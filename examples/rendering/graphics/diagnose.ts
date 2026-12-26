import { readFileSync } from 'node:fs'
import { load } from './freeze'
import { breakdown } from './intervals'
import { readCapture, file, type Result } from './series'
import { modes } from './route'
import { distribution } from './stats'
import { neighbourhood } from './exposure'
import { revisionFor } from './builds'

const [where, only = 'all', version = 'baseline'] = process.argv.slice(2)
const h = Number(where)
if (h !== 720 && h !== 1080) throw Error('Expected 720 or 1080')
revisionFor(version)
const { input, frames } = load(h)
const native = readCapture('webgpu', h, 'native', input)
for (const mode of modes.filter((m) => only === 'all' || m === only)) {
  const data = readCapture('webgpu', h, mode, input, version)
  const values = new Map<string, number[]>()
  for (const [i, mask] of frames.entries()) {
    const a = native.data.pixels[i].values.reveals,
      b = data.data.pixels[i].values.reveals
    for (const [k, [pixel]] of mask.reveals.entries()) {
      const label = neighbourhood(h, mode, mask.seq, pixel)
      if (!values.has(label)) values.set(label, [])
      values.get(label)!.push(Math.abs(a[k] - b[k]))
    }
  }
  const threshold = data.data.metrics.revealed.p95
  console.log(mode, 'reveal p95', threshold, 'n, at or above p95, within-class p95')
  for (const [key, list] of values)
    console.log(key, list.length, list.filter((v) => v >= threshold).length, distribution(list).p95)
  const time = Array.from({ length: 5 }, (_, i) => {
    const run: Result = JSON.parse(
      readFileSync(file('webgpu', h, mode, 'cost' + (i + 1), version), 'utf8'),
    )
    if (run.input !== input || run.data.kind !== 'cost' || !run.data.pass)
      throw Error('Missing valid time')
    return breakdown(run.data.measures)
  })
  const med = (rows: number[]) => distribution(rows).p50
  const labels = new Set(time.flatMap((r) => r.details.map((d) => d.label)))
  const tails = [...labels]
    .map((label) => ({
      label,
      ms: med(time.map((r) => r.details.find((x) => x.label === label)?.slowMean ?? 0)),
    }))
    .sort((a, b) => b.ms - a.ms)
  console.log(
    'median overlap',
    med(time.map((r) => r.overlap.p50)),
    'longest mean completion gaps in p95 tail',
    tails.slice(0, 4),
  )
}
