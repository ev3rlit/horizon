// Judge-only seam diagnostics at a fixed physical scale. No fitted data enters generation.
import { math } from 'everlight-engine/observation/analysis'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { maps } from './maps.mjs'
import { extent } from './context.mjs'

function observe({ side: n, luma, height }) {
  assert.equal(n, 512)
  const width = Math.round(n * 0.05)
  const energy = (values) => {
    const columns = new Float64Array(n)
    for (let i = 0; i < values.length; i++) if (i % n) columns[i % n] += (values[i] - values[i - 1]) ** 2
    const sum = columns.reduce((a, b) => a + b, 0)
    return columns.map((v) => (sum ? v / sum : 0))
  }
  const c = energy(luma),
    h = energy(height)
  let left = 0,
    best = 0
  for (let x = 0; x <= n - width; x++) {
    let value = 0
    for (let j = x; j < x + width; j++) value += c[j] + h[j]
    if (value > best) {
      best = value
      left = x
    }
  }
  function channel(values, columns) {
    let fabric = 0,
      count = 0
    const y = new Float64Array(n)
    for (let i = 0; i < values.length; i++) {
      const x = i % n
      if (x >= left && x < left + width) y[Math.floor(i / n)] += values[i] / width
      else if (x > 0 && x !== left + width && i >= n) {
        fabric += (values[i] - values[i - 1]) ** 2 + (values[i] - values[i - n]) ** 2
        count += 2
      }
    }
    const line = { values: y, width: n, height: 1 }
    const { power } = math.spectrum(line, 'hann')
    let peak = 8,
      total = 0
    for (let k = 8; k <= 128; k++) {
      if (power[k] > power[peak]) peak = k
      total += power[k]
    }
    // Match the same lag when comparing candidates. Do not fit each lag to a different peak.
    const corr = Array.from(
      { length: 64 },
      (_, i) => math.pairs(line, line, [i + 1, 0], 'valid').correlation,
    )
    return {
      bandEnergy: columns.slice(left, left + width).reduce((a, b) => a + b, 0),
      clothRms: Math.sqrt(fabric / count),
      peak: total ? peak : null,
      peakShare: total ? power[peak] / total : null,
      corr,
    }
  }
  return {
    center: best ? (left + width / 2) / n : null,
    luma: channel(luma, c),
    height: channel(height, h),
  }
}
const [dir, ref = dir] = process.argv.slice(2)
const read = (path) => observe(maps(join(path, '512-0.f32')))
const target = read(ref),
  measured = dir === ref ? target : read(dir)
const delta = {}
function add(name, a, b) {
  delta[name] = Number.isFinite(a) && Number.isFinite(b) ? b - a : null
}
add('center', target.center, measured.center)
for (const k of ['luma', 'height']) {
  const a = target[k],
    b = measured[k]
  for (const m of ['bandEnergy', 'clothRms', 'peak', 'peakShare']) add(k + '.' + m, a[m], b[m])
  if (a.peak) {
    const lag = Math.round(512 / a.peak)
    add(k + '.correlationAtReferencePeriod', a.corr[lag - 1], b.corr[lag - 1])
  }
}
writeFileSync(
  join(dir, 'denim.json'),
  JSON.stringify({ extent, side: 512, bandWidthPx: 26, target, measured, delta }, null, 2),
)
