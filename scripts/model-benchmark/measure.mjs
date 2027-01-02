// Run against the frozen engine. All numbers stay in the evaluator directory.
import { math, grid, scaleDescriptor } from 'everlight-engine/observation/analysis'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { maps } from './maps.mjs'
import { extent } from './context.mjs'
const [directory, ref] = process.argv.slice(2)
const sample = (sorted, p) => (sorted.length ? sorted[Math.floor((sorted.length - 1) * p)] : null)
const quantiles = (arr, ps = [0.05, 0.5, 0.95]) => {
  const values = Float64Array.from(arr).sort()
  return ps.map((p) => sample(values, p))
}
function deviation(v) {
  let s = 0,
    t = 0
  for (const x of v) {
    s += x
    t += x * x
  }
  return Math.sqrt(Math.max(0, t / v.length - (s / v.length) ** 2))
}
function geometry(g, cut) {
  const { labels, ids, count, sizes } = math.components(g, cut, { connectivity: 8 })
  const n = g.width,
    step = (extent * 1000) / n
  const acc = new Map(
    ids.map((k, i) => [k, { s: sizes[i], x: 0, y: 0, xx: 0, yy: 0, xy: 0, edge: false }]),
  )
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] < 0) continue
    const r = acc.get(labels[i]),
      x = i % n,
      y = Math.floor(i / n)
    r.x += x
    r.y += y
    r.xx += x * x
    r.yy += y * y
    r.xy += x * y
    r.edge ||= !x || !y || x === n - 1 || y === n - 1
  }
  const diameter = [],
    stretch = [],
    centres = []
  for (const r of acc.values()) {
    const x = r.x / r.s,
      y = r.y / r.s
    centres.push([x, y])
    if (r.edge) continue
    diameter.push(2 * step * Math.sqrt(r.s / Math.PI))
    const a = r.xx / r.s - x * x + 1 / 12,
      b = r.yy / r.s - y * y + 1 / 12,
      c = r.xy / r.s - x * y
    const diff = Math.hypot(a - b, 2 * c)
    stretch.push(Math.sqrt((a + b + diff) / (a + b - diff)))
  }
  const nearest = []
  if (count > 1) {
    centres.sort((a, b) => a[0] - b[0])
    for (let j = 0; j < count; j++) {
      const [x, y] = centres[j]
      let best = Infinity
      for (const d of [-1, 1])
        for (let k = j + d; k >= 0 && k < count; k += d) {
          const [u, v] = centres[k]
          if ((u - x) ** 2 >= best) break
          best = Math.min(best, (u - x) ** 2 + (v - y) ** 2)
        }
      nearest.push(Math.sqrt(best) * step)
    }
  }
  return {
    cutM: cut,
    count,
    perM2: count / (extent * extent),
    interior: diameter.length,
    diameterMm: quantiles(diameter),
    aspect: quantiles(stretch),
    nearestMm: quantiles(nearest),
  }
}
async function describe(data, ref) {
  const { height: h, side: n, count, color, normal, roughness: r, luma: y } = data
  const gridOf = (values) => ({ width: n, height: n, spacing: [extent / n, extent / n], values })
  const pair = (a, b) => math.pairs(gridOf(a), gridOf(b)).correlation
  const hq = quantiles(h, [0.05, 0.25, 0.5, 0.75, 0.95])
  const cuts = (ref?.heightQ ?? hq).slice(1, 4)
  const classify = (t) => (t < cuts[0] ? 0 : t < cuts[1] ? 1 : t < cuts[2] ? 2 : 3)
  const groups = Array.from({ length: 4 }, () => ({ count: 0, roughness: 0, luma: 0 }))
  for (let i = 0; i < count; i++) {
    const c = groups[classify(h[i])]
    c.count++
    c.roughness += r[i]
    c.luma += y[i]
  }
  for (const c of groups) {
    c.roughness = c.count ? c.roughness / c.count : null
    c.luma = c.count ? c.luma / c.count : null
  }
  const grad = math.gradient(gridOf(h), 'valid').magnitude
  const stats = {
    side: n,
    count,
    heightQ: hq,
    heightWidthMm: 1000 * (hq[4] - hq[0]),
    roughnessQ: quantiles(r),
    lumaQ: quantiles(y),
    rgbQ: [0, 1, 2].map((c) => quantiles(Float32Array.from(h, (_, i) => color[i * 3 + c]))),
    slopeQ: quantiles(grad.values.filter((_, i) => grad.mask[i])),
    tiltDegQ: quantiles(
      Float32Array.from(
        h,
        (_, i) => (Math.acos(Math.min(1, Math.max(-1, normal[3 * i + 2]))) * 180) / Math.PI,
      ),
    ),
    lumaSD: deviation(y),
    groups,
    correlations: { heightRoughness: pair(h, r), heightLuma: pair(h, y), roughnessLuma: pair(r, y) },
    components: [cuts[1], cuts[2]].map((t) => geometry(gridOf(h), t)),
  }
  const patch = []
  for (let a = 0; a < 8; a++)
    for (let b = 0; b < 8; b++) {
      const values = []
      for (let j = 0; j < n / 8; j++)
        for (let i = 0; i < n / 8; i++) values.push(y[(j + (b * n) / 8) * n + i + (a * n) / 8])
      patch.push(deviation(values))
    }
  stats.localContrastQ = quantiles(patch)
  for (const [name, values, unit] of [
    ['height', h, 'm'],
    ['luminance', y, 'normalized'],
  ]) {
    const g = gridOf(values)
    const spatial = grid({
      ...g,
      step: g.spacing,
      role: name,
      unit,
      quantity: unit === 'm' ? 'height' : 'ratio',
    })
    const d = await scaleDescriptor(spatial)
    if (d.state !== 'ok') throw Error(d.reason)
    const { power } = math.spectrum(g, 'hann'),
      freq = [0, 0, 0, 0]
    for (let i = 1; i < count; i++) {
      const x = i % n,
        z = Math.floor(i / n),
        k = Math.hypot(Math.min(x, n - x), Math.min(z, n - z))
      if (k > n / 2) continue
      freq[k < 12 ? 0 : k < 48 ? 1 : k <= 128 ? 2 : 3] += power[i]
    }
    stats[name] = {
      sd: Object.fromEntries(Object.entries(d.descriptor.features).map(([k, v]) => [k, v.value])),
      power: freq,
      axisCorrelation: [1, 2, 4, 8, 16].map((k) =>
        [0, 1].map(
          (axis) => math.pairs(g, g, axis ? [0, (k * extent) / n] : [(k * extent) / n, 0]).correlation,
        ),
      ),
      seam: math.seam(g),
    }
  }
  return stats
}
for (const file of readdirSync(directory).filter((f) => /^\d+-\d+\.f32$/.test(f))) {
  const data = maps(join(directory, file))
  const baseline = ref ? JSON.parse(readFileSync(join(ref, data.side + '-0.json'))) : null
  const stats = await describe(data, baseline)
  const rows = {}
  function walk(a, b, k = '') {
    if (a === null || b === null || typeof a === 'number') {
      let delta = a === null || b === null ? null : a - b
      rows[k] = { reference: b, candidate: a, delta, distance: delta === null ? null : Math.abs(delta) }
    } else for (const id of Object.keys(a)) walk(a[id], b[id], k ? k + '.' + id : id)
  }
  if (baseline) {
    walk(stats, baseline)
    writeFileSync(join(directory, file.replace('.f32', '.diff.json')), JSON.stringify(rows, null, 2))
  }
  writeFileSync(join(directory, file.replace('.f32', '.json')), JSON.stringify(stats, null, 2))
  console.log(file, 'ok')
}
