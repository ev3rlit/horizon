// Each timestamp window includes time spent waiting on other work. Preserve
// intersections and the time since the preceding completion separately.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { elapsed, quantiles } from '../verify/clock.mjs'

const names = ['cloud.trace', 'volume.march', 'atmosphere.aerial']
export function windows(labels, timing) {
  const spans = timing.passes.filter((p) => p.length === 3).map(([k, a, b]) => [a, b, labels[k]])
  assert(Math.abs(elapsed(spans) - timing.gpu) < 1e-8)
  const [cloud, fog, air] = names.map((id) => {
    const rows = spans.filter((s) => s[2] === id)
    assert.equal(rows.length, 1, id)
    assert(rows[0][1] > rows[0][0])
    return rows[0]
  })
  // Group simultaneous completions. Exclude gaps between occupied spans.
  function increment([start, end]) {
    if (spans.filter((s) => s[1] === end).length !== 1) return null
    const previous = Math.max(0, ...spans.map((s) => (s[1] < end ? s[1] : 0)))
    const clipped = spans
      .map(([a, b]) => [Math.max(previous, a), Math.min(end, b)])
      .filter(([a, b]) => b > a)
    return elapsed(clipped)
  }
  const share = Math.max(0, Math.min(cloud[1], fog[1]) - Math.max(cloud[0], fog[0])) / 1e6
  const duration = ([a, b]) => (b - a) / 1e6
  return {
    gpu: timing.gpu,
    cloud: duration(cloud),
    fog: duration(fog),
    air: duration(air),
    share,
    union: duration(cloud) + duration(fog) - share,
    cloudEnd: increment(cloud),
    fogEnd: increment(fog),
    airEnd: increment(air),
  }
}

export function analyze(record) {
  assert.equal(record.api, 'webgpu')
  assert.equal(record.runs.length, 5)
  const trials = record.runs.map(({ data }) => {
    const rows = data.measures.slice(60).map(({ seq, timing, cascades, cycles }, index) => {
      assert.equal(seq, 60 + index)
      return { seq, cascades, charged: cycles.map((c) => c[2]), ...windows(record.labels, timing) }
    })
    assert.equal(rows.length, 240)
    const p = (key) => quantiles(rows.map((r) => r[key]).filter((x) => x !== null))
    const limits = Object.fromEntries(
      ['gpu', 'cloud', 'fog', 'air', 'share', 'union', 'cloudEnd', 'fogEnd', 'airEnd'].map((k) => [
        k,
        p(k),
      ]),
    )
    assert.equal(data.summary.gpu.p95, limits.gpu.p95)
    const slow = rows.filter((r) => r.gpu >= limits.gpu.p95)
    const observed = (set) => ({
      n: set.length,
      overlap: set.filter((r) => r.share > 0).length,
      cloud95: set.filter((r) => r.cloud >= limits.cloud.p95).length,
      fog95: set.filter((r) => r.fog >= limits.fog.p95).length,
      both95: set.filter((r) => r.cloud >= limits.cloud.p95 && r.fog >= limits.fog.p95).length,
      shadow: set.filter((r) => r.charged[0] > 0).length,
      sky: set.filter((r) => r.charged[1] > 0).length,
      dome: set.filter((r) => r.charged[2] > 0).length,
      ibl: set.filter((r) => r.charged[3] > 0).length,
      cascades: set.filter((r) => r.cascades > 0).length,
      travel: set.filter((r) => r.seq >= 120 && r.seq < 240).length,
      tied: set.filter((r) => r.cloudEnd === null || r.fogEnd === null || r.airEnd === null).length,
    })
    return { limits, all: observed(rows), slow: observed(slow), seq: slow.map((r) => r.seq) }
  })
  function counts(k) {
    return Object.fromEntries(
      Object.keys(trials[0][k]).map((id) => [id, trials.reduce((n, t) => n + t[k][id], 0)]),
    )
  }
  return {
    all: counts('all'),
    slow: counts('slow'),
    times: Object.fromEntries(
      Object.keys(trials[0].limits).map((k) => [
        k,
        ['p50', 'p95'].map((q) => quantiles(trials.map((t) => t.limits[k][q])).p50),
      ]),
    ),
    tail: trials.map((t) => t.seq),
  }
}

export function run() {
  const out = {}
  for (const h of [720, 1080])
    for (const mode of ['native', 'spatial', 'temporal', 'taa']) {
      const name = 'webgpu-' + h + '-' + mode + '-baseline'
      out[name] = analyze(
        JSON.parse(
          gunzipSync(readFileSync('docs/features/graphics/v1/measurements/' + name + '.json.gz')),
        ),
      )
    }
  return out
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(run(), null, 2))
