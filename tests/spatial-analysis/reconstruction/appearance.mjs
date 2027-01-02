// Additional post-freeze visual diagnostics. Only aggregate values are written.
import { asset } from './assets.mjs'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { math } from 'everlight-engine/observation/analysis'
import { captures } from '../reference.mjs'
import { decoded } from '../structure/score.mjs'
import { dir, temp, save, read, context, events, sha } from './common.mjs'
assert.equal(events().at(-1).sha, sha(dir + '/selection.json'))
const output = []
function inspect(s) {
  const { heightM, width, height, extentM } = s.samples
  const rgb = captures(s.samples).diffuse
  const values = Float64Array.from(
    heightM,
    (_, i) => 0.2126 * rgb[3 * i] + 0.7152 * rgb[3 * i + 1] + 0.0722 * rgb[3 * i + 2],
  )
  const grid = { width, height, values, spacing: [extentM[0] / width, extentM[1] / height] }
  const h = Float64Array.from(heightM).sort()
  const mean = (test) => {
    const group = values.filter((_, i) => test(heightM[i]))
    return group.reduce((a, b) => a + b, 0) / group.length
  }
  const lo = math.quantile(h, 0.2),
    hi = math.quantile(h, 0.8)
  // Edges in each surface's own height field. Use a fixed count to avoid a threshold tie at zero.
  function edge(stride) {
    const samples = []
    for (let i = 0; i < heightM.length - stride; i++) {
      if (stride === 1 && i % width === width - 1) continue
      const d = heightM[i + stride] - heightM[i]
      samples.push([Math.abs(d), Math.sign(d) * (values[i + stride] - values[i])])
    }
    const n = Math.floor(samples.length / 10)
    return (
      samples
        .sort((a, b) => b[0] - a[0])
        .slice(0, n)
        .reduce((s, x) => s + x[1], 0) / n
    )
  }
  return {
    lines: [0, 1].map((axis) => math.lineSupport(grid, axis).value),
    highMinusLow: mean((t) => t >= hi) - mean((t) => t <= lo),
    edge: [edge(1), edge(width)],
  }
}
for (const [i, { id }] of read(dir + '/selection.json').entries()) {
  const ctx = context(i)
  const doc = asset('base', id)
  const x = read(dir + '/' + id + '-101.json')
  const row = { id, reference: inspect(ctx.surface) }
  for (const k of ['B', 'S', 'new'])
    row[k] = inspect(decoded(temp + '/' + id + '-' + k + '.f32', doc, x[k].sha256))
  output.push(row)
}
const baseline = output.map((x) =>
  Object.fromEntries(
    Object.entries(x).map(([k, v]) =>
      k === 'id' ? [k, v] : [k, { lines: v.lines, highMinusLow: v.highMinusLow }],
    ),
  ),
)
if (process.argv.includes('--record') && !existsSync(dir + '/appearance.json'))
  save(dir + '/appearance.json', baseline)
assert.deepEqual(read(dir + '/appearance.json'), baseline)
const edges = output.map((x) =>
  Object.fromEntries(Object.entries(x).map(([k, v]) => (k === 'id' ? [k, v] : [k, v.edge]))),
)
if (process.argv.includes('--record') && !existsSync(dir + '/edges.json'))
  save(dir + '/edges.json', edges)
assert.deepEqual(read(dir + '/edges.json'), edges)
console.log(JSON.stringify(output.slice(2, 4)))
