// Pass the output directory from bench-geometry.mjs or check the adjacent evidence.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'

const root = process.argv[2] || import.meta.dirname
function read(name) {
  const file = join(root, name + '.json')
  return JSON.parse(existsSync(file) ? readFileSync(file) : gunzipSync(readFileSync(file + '.gz')))
}
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length
function summarize(samples) {
  const times = samples.map((s) => s.ms).sort((a, b) => a - b)
  const measured = samples.filter((s) => s.gpu !== null)
  assert.ok(times.length > 0 && measured.length > 0)
  assert.ok(
    samples.every(
      ({ geometry: g }) => g.residentBytes + g.stagedBytes + g.pendingBytes <= g.budgetBytes,
    ),
  )
  return {
    n: samples.length,
    ms: mean(times),
    fps: 1000 / mean(times),
    p95: times[Math.ceil(times.length * 0.95) - 1],
    cpu: mean(samples.map((s) => s.cpu)),
    gpu: mean(measured.map((s) => s.gpu)),
    gpuSamples: measured.length,
    wait: mean(samples.map((s) => s.wait)),
    draws: mean(samples.map((s) => s.draws)),
  }
}
const groups = new Map()
for (const order of ['forward', 'reverse', 'webgl2']) {
  const webgpu = order !== 'webgl2'
  for (const variant of webgpu ? ['before', 'gpu', 'after'] : ['before', 'after']) {
    const name = order + '/' + variant
    const row = read(name)
    assert.deepEqual(row.errors, [])
    assert.deepEqual(row.start.eye, [-0.47, 1.48, 9.3])
    assert.deepEqual(row.end.eye, row.start.eye)
    assert.ok(row.walk.end.eye[2] <= 4.5)
    assert.equal(row.end.geometry.requests, row.start.geometry.requests)
    const g = row.end.geometry
    assert.equal(g.sourceTriangles, 2223510)
    assert.ok(g.resident > 8 && g.resident < g.total)
    assert.equal(row.api, webgpu ? 'webgpu' : 'webgl2')
    if (webgpu) assert.equal(row.device.fallback, false)
    else assert.doesNotMatch(row.device.renderer, /swiftshader/i)
    if (variant !== 'before') {
      const path = webgpu ? (variant === 'after' ? 'hybrid' : 'gpu') : 'cpu'
      assert.equal(g.path, path)
      if (webgpu) {
        assert.ok(g.visited > 0 && g.feedbackFrame > row.start.geometry.feedbackFrame)
        if (path === 'hybrid')
          assert.ok(g.rasterTriangles > 0 && g.rasterPixels > 0 && g.rasterFrame >= 0)
        else assert.equal(g.rasterTriangles, 0)
      }
    }
    if (variant === 'after' && order !== 'reverse') {
      assert.equal(row.full.resident, 56)
      assert.equal(row.full.selectedTriangles, g.sourceTriangles)
      assert.equal(row.clear.resident, 8)
      assert.ok(row.missing.failed > 0 && row.missing.fallbacks > 0)
      assert.ok(row.missing.selectedTriangles < row.restore.selectedTriangles)
      assert.equal(row.recovered.selectedTriangles, row.restore.selectedTriangles)
      assert.notEqual(row.moved.geometry.selectedTriangles, g.selectedTriangles)
    }
    for (const movement of ['profile', 'walk']) {
      const { samples, size } = read(name + '-' + movement)
      assert.deepEqual(size, [1920, 1080])
      const record = movement === 'profile' ? row : row.walk
      assert.equal(record.samples, samples.length)
      if (movement === 'profile') assert.ok(samples.length >= 90)
      const s = summarize(samples)
      for (const key of ['ms', 'fps', 'p95', 'gpu', 'gpuSamples', 'cpu', 'wait'])
        assert.ok(Math.abs(record.summary[key] - s[key]) < 1e-6, name + ' ' + key)
      const id = row.api + '/' + variant + '/' + movement
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id).push(...samples)
      console.log(name, movement, s.n, s.fps.toFixed(2), 'FPS', s.gpu.toFixed(2), 'GPU ms')
    }
  }
}
const values = Object.fromEntries(
  [...groups].map(([k, v]) => [
    k,
    Object.fromEntries(Object.entries(summarize(v)).map(([key, n]) => [key, +n.toFixed(3)])),
  ]),
)
console.table(values)
for (const motion of ['profile', 'walk']) {
  const hybrid = groups.get('webgpu/after/' + motion)
  const timings = {}
  for (const pass of ['traverse', 'classify', 'depth', 'owner', 'resolve']) {
    const samples = hybrid.flatMap((s) => s.gpuPass['geometry.virtual.' + pass] ?? [])
    assert.ok(samples.length)
    timings[pass] = +mean(samples).toFixed(4)
  }
  console.log(motion, 'WebGPU pass times (ms, not additive)', timings)
}
const images = read('images/comparison')
const [a, b] = ['gpu', 'hybrid'].map((name) =>
  PNG.sync.read(readFileSync(join(root, 'images', name + '.png'))),
)
assert.deepEqual([a.width, a.height, b.width, b.height], [1920, 1080, 1920, 1080])
for (const key of ['time', 'eye', 'target', 'size', 'frame'])
  assert.deepEqual(images.gpu[key], images.hybrid[key])
assert.equal(images.gpu.geometry.selectedTriangles, images.hybrid.geometry.selectedTriangles)
assert.ok(images.hybrid.geometry.rasterPixels > 0)
let error = 0,
  peak = 0,
  changed = 0,
  above = 0
for (let i = 0; i < a.data.length; i += 4) {
  const delta = [0, 1, 2].map((c) => Math.abs(a.data[i + c] - b.data[i + c]))
  error += delta[0] + delta[1] + delta[2]
  peak = Math.max(peak, ...delta)
  if (Math.max(...delta) > 0) changed++
  if (Math.max(...delta) > 16) above++
}
assert.equal(error / (a.width * a.height * 3), images.comparison.meanAbsoluteChannelError)
assert.equal(peak, images.comparison.maxChannelError)
assert.equal(changed, images.comparison.changed)
assert.equal(above, images.comparison.above16)
assert.ok(above / (a.width * a.height) < 0.02)
console.log(images.comparison)
