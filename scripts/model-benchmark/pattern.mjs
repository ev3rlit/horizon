// Judge-only structural diagnostics. Keep both signals and all three distances separate.
import { math } from 'everlight-engine/observation/analysis'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { maps } from './maps.mjs'
import { extent } from './context.mjs'
const [directory, reference] = process.argv.slice(2)
const read = (dir) => maps(join(dir, '512-0.f32'))
const target = read(reference ?? directory)
const candidate = reference ? read(directory) : target
assert.equal(target.side, 512)
assert.equal(candidate.side, target.side)
const n = target.side,
  step = extent / n
function normalize(a) {
  const sum = a.reduce((s, x) => s + x, 0)
  return sum > 0 ? a.map((v) => v / sum) : null
}
function describe(values) {
  const g = { width: n, height: n, spacing: [step, step], values }
  const { x, y, magnitude } = math.gradient(g, 'valid')
  const bins = Array(18).fill(0)
  for (let i = 0; i < values.length; i++) {
    const angle = Math.atan2(y.values[i], x.values[i])
    bins[Math.round((angle / Math.PI + 1) * 18) % 18] += magnitude.values[i]
  }
  const { power, peaks } = math.spectrum(g, 'hann')
  power[0] = 0
  const axis = (vertical) =>
    Array.from({ length: n / 4 }, (_, i) => {
      const d = (i + 1) * step
      return math.pairs(g, g, vertical ? [0, d] : [d, 0], 'valid').correlation
    })
  return {
    gradientAxis: normalize(bins),
    power: normalize(power),
    peaksPerM: peaks.slice(0, 8),
    x: axis(false),
    y: axis(true),
  }
}
function difference(a, b, scale) {
  if (!a || !b || !a.every(Number.isFinite) || !b.every(Number.isFinite)) return null
  return a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) * scale
}
const result = { side: n, stepM: step, lagStartPx: 1, angleStepDeg: 10 }
for (const key of ['luma', 'height']) {
  const a = describe(target[key]),
    b = reference ? describe(candidate[key]) : a
  const { power, ...features } = b
  result[key] = {
    ...features,
    vsReference: {
      gradientTV: difference(a.gradientAxis, b.gradientAxis, 0.5),
      powerTV: difference(a.power, power, 0.5),
      xMAE: difference(a.x, b.x, 1 / a.x.length),
      yMAE: difference(a.y, b.y, 1 / a.y.length),
    },
  }
}
writeFileSync(join(directory, 'pattern.json'), JSON.stringify(result, null, 2))
