// Judge-only proxy for exposed material. Fix one colour threshold from the reference.
import { math } from 'everlight-engine/observation/analysis'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { maps } from './maps.mjs'
import { extent } from './context.mjs'

function redMinusGreen({ color, count }) {
  return Float64Array.from({ length: count }, (_, i) => color[3 * i] - color[3 * i + 1])
}
function otsu(values) {
  const sorted = values.slice().sort(),
    n = values.length
  const total = sorted.reduce((s, v) => s + v, 0)
  let sum = 0,
    best = -1,
    cut
  for (let i = 1; i < n; i++) {
    sum += sorted[i - 1]
    if (sorted[i] === sorted[i - 1]) continue
    const score = i * (n - i) * (sum / i - (total - sum) / (n - i)) ** 2
    if (score > best) {
      best = score
      cut = (sorted[i - 1] + sorted[i]) / 2
    }
  }
  assert.ok(Number.isFinite(cut), 'constant reference colour')
  return cut
}
function describe(data, cut, widthM) {
  const { side: n, count, height, roughness } = data
  const values = redMinusGreen(data).map((v) => Number(v < cut))
  const { sizes } = math.components({ width: n, height: n, values }, 0.5, { connectivity: 8 })
  let crossings = 0
  const groups = [0, 1].map(() => ({ count: 0, h: 0, r: 0 }))
  for (let i = 0; i < count; i++) {
    const group = groups[values[i]]
    group.count++
    group.h += height[i]
    group.r += roughness[i]
    if (i % n && values[i] !== values[i - 1]) crossings++
    if (i >= n && values[i] !== values[i - n]) crossings++
  }
  const [paint, low] = groups
  const delta = (key) =>
    paint.count && low.count ? low[key] / low.count - paint[key] / paint.count : null
  const h = delta('h')
  assert.equal(
    sizes.reduce((a, b) => a + b, 0),
    low.count,
  )
  return {
    coverage: low.count / count,
    components: sizes.length,
    largestAreaFraction: sizes.reduce((a, b) => Math.max(a, b), 0) / count,
    interiorEdgeMPerM2: crossings / (n * widthM),
    meanHeightDeltaMm: h === null ? null : 1000 * h,
    meanRoughnessDelta: delta('r'),
  }
}
const [dir, reference = dir] = process.argv.slice(2)
const load = (path) => maps(join(path, '512-0.f32'))
const ref = load(reference),
  subject = load(dir)
assert.equal(ref.side, 512)
assert.equal(subject.side, ref.side)
const cut = otsu(redMinusGreen(ref))
const target = describe(ref, cut, extent),
  measured = describe(subject, cut, extent)
const delta = Object.fromEntries(
  Object.keys(target).map((k) => [k, measured[k] === null ? null : measured[k] - target[k]]),
)
writeFileSync(join(dir, 'wall.json'), JSON.stringify({ cut, target, measured, delta }, null, 2))
