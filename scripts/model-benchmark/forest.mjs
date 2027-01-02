// Fixed colour selectors, not object labels. Measure the same physical area on both surfaces.
import { math } from 'everlight-engine/observation/analysis'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { maps } from './maps.mjs'
import { extent } from './context.mjs'

function observe({ side: n, count, color, luma, height, roughness }) {
  assert.equal(n, 512)
  const step = extent / n,
    result = {}
  function region(name, select) {
    const mask = Float32Array.from(luma, (_, i) =>
      Number(select(color[3 * i], color[3 * i + 1], color[3 * i + 2])),
    )
    const { sizes } = math.components(
      { width: n, height: n, spacing: [step, step], values: mask },
      0.5,
      { connectivity: 8 },
    )
    let pixels = 0,
      h = 0,
      r = 0,
      edges = 0,
      sum = 0
    const patches = new Float64Array((n / 32) ** 2)
    for (let i = 0; i < count; i++) {
      if (!mask[i]) continue
      const x = i % n,
        y = Math.floor(i / n)
      pixels++
      h += height[i]
      r += roughness[i]
      patches[Math.floor(y / 32) * (n / 32) + Math.floor(x / 32)] += 1 / 1024
      if (x && mask[i - 1]) {
        edges++
        sum += (luma[i] - luma[i - 1]) ** 2
      }
      if (y && mask[i - n]) {
        edges++
        sum += (luma[i] - luma[i - n]) ** 2
      }
    }
    const coverage = pixels / count
    const parts = Array.from(sizes).sort((a, b) => a - b)
    assert.equal(
      parts.reduce((a, b) => a + b, 0),
      pixels,
    )
    const values = {
      coverage,
      patchSD: Math.sqrt(patches.reduce((a, v) => a + (v - coverage) ** 2, 0) / patches.length),
      components: parts.length,
      largestFraction: pixels ? parts.at(-1) / pixels : null,
      p95AreaCm2: pixels ? parts[Math.floor(0.95 * (parts.length - 1))] * step ** 2 * 1e4 : null,
      localLumaRms: edges ? Math.sqrt(sum / edges) : null,
      meanHeightMm: pixels ? (h / pixels) * 1000 : null,
      meanRoughness: pixels ? r / pixels : null,
    }
    for (const [k, v] of Object.entries(values)) result[name + '.' + k] = v
    return values
  }
  const olive = region('olive', (r, g, b) => g >= 0.78 * r && g > 2 * b)
  const warm = region('warm', (r, g, b) => r >= 1.9 * g && r > 3 * b)
  for (const k of ['meanHeightMm', 'meanRoughness'])
    result['oliveMinusWarm.' + k] = olive.coverage && warm.coverage ? olive[k] - warm[k] : null
  return result
}
const [dir, ref = dir] = process.argv.slice(2)
const read = (path) => observe(maps(join(path, '512-0.f32')))
const target = read(ref),
  measured = dir === ref ? target : read(dir),
  delta = {}
for (const k of Object.keys(target))
  delta[k] = measured[k] === null || target[k] === null ? null : measured[k] - target[k]
writeFileSync(
  join(dir, 'forest.json'),
  JSON.stringify({ side: 512, extent, target, measured, delta }, null, 2),
)
