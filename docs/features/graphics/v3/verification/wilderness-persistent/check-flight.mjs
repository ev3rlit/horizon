// Independent of the four 600-frame measurements. Read the uninterrupted
// 75-second flight and its separately frozen boundary samples.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = process.argv[2] ?? join(here, 'current')
const load = (stem) => JSON.parse(gunzipSync(readFileSync(join(root, stem + '.json.gz'))))
const { bundle } = JSON.parse(readFileSync(join(here, 'manifest-second.json')))
const near = (x, y) => assert.ok(Math.abs(x - y) < 0.001, x + ' differs from ' + y)
const sum = (a) => a.reduce((n, k) => n + k, 0)
const p = (a, q) => a.toSorted((x, y) => x - y)[Math.ceil(a.length * q) - 1]
const step = (a, b) => {
  const d = Math.hypot(b.pose.x - a.pose.x, b.pose.z - a.pose.z)
  assert.ok(d > 0 && d < 3.31 && Math.abs(d - 33 * (b.time - a.time)) < 0.005)
  return d
}
for (const api of ['webgpu', 'webgl2']) {
  const verifyDevice = (d) => {
    assert.deepEqual([d.api, d.size, d.trees, d.reach, d.bundle], [api, [3840, 2160], 101023, 2, bundle])
    assert.ok(!d.renderer.isFallbackAdapter && !/swiftshader|llvmpipe/i.test(JSON.stringify(d.renderer)))
  }
  const id = api + '-2160'
  const { facts, runs, aggregate } = load('soak-' + id)
  verifyDevice(facts)
  assert.equal(runs.length, 1)
  const { view, warmup, duration, rows, totals } = runs[0]
  assert.deepEqual([view, warmup, duration], [6, 48, 75000])
  assert.deepEqual(totals, aggregate)
  let route = 0
  for (const [i, r] of rows.entries()) {
    assert.deepEqual([r.view, r.wind, r.paused, r.renderSize], [view, true, false, [3840, 2160]])
    assert.ok(r.ms > 0 && r.candidates > 0 && r.draws > 0 && r.cpu >= 0)
    assert.ok(r.gpu === null || (r.gpu >= 0 && !r.missing))
    if (!i) continue
    const a = rows[i - 1]
    assert.equal(a.submission + 1, r.submission)
    assert.equal(a.frame + 1, r.frame)
    near(a.now + a.ms, r.now)
    route += step(a, r)
  }
  const dt = rows.map((r) => r.ms),
    span = sum(dt)
  assert.ok(
    span >= duration - 0.01 && span - dt.at(-1) < duration + 0.01 && route > 2430 && route < 2480,
  )
  assert.ok(rows.at(-1).pose.z - rows[0].pose.z > 2048)
  const n = dt.length,
    over25 = dt.filter((x) => x > 25).length
  const gpu = rows.filter((r) => r.gpu !== null).map((r) => r.gpu)
  assert.deepEqual(
    [n, p(dt, 0.95), p(dt, 0.99), over25, gpu.length],
    [totals.frames, totals.p95, totals.p99, totals.over25, totals.gpuSamples],
  )
  near((1000 * n) / span, totals.fps)
  if (gpu.length) near(p(gpu, 0.95), totals.gpuP95)
  console.log(
    id,
    'distance',
    route.toFixed(1),
    'm, frames/GPU',
    n,
    gpu.length,
    'FPS p95 p99 max >25',
    totals.fps,
    totals.p95,
    totals.p99,
    Math.max(...dt),
    over25,
  )
  const sweeps = load('crossings-' + id)
  assert.deepEqual(
    sweeps.map((x) => x.z),
    [0, 1024, 1963, 2048],
  )
  for (const { hardware, z, samples, crossing } of sweeps) {
    verifyDevice(hardware)
    assert.ok(samples[0].pose.z < z - 6 && samples.at(-1).pose.z >= z + 6)
    assert.equal(
      crossing,
      samples.findIndex((a) => a.pose.z >= z),
    )
    const cover = samples.map(({ lower, pixels }, i) => {
      if (i) step(samples[i - 1], samples[i])
      const n = (3840 * 2160) / 2
      assert.equal(sum(Object.values(pixels)), n * 2)
      assert.equal(sum(Object.values(lower)), n)
      const area = n - lower.sky - lower.mulch - lower.relief
      assert.ok(area > 0 && area <= n)
      return (100 * area) / n
    })
    const diffs = cover.slice(1).map((v, i) => Math.abs(v - cover[i]))
    console.log(
      id,
      z,
      'frames',
      samples.length,
      'crossing and worst step (pp)',
      diffs[crossing - 1].toFixed(3),
      Math.max(...diffs).toFixed(3),
    )
  }
}
