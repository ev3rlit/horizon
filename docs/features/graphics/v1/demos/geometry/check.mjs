// Recompute the published interval statistics and compare the recorded transition states.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)))
const sum = (ns) => ns.reduce((a, b) => a + b, 0)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6)
const cuts = []
for (const api of ['webgpu', 'webgl2']) {
  for (const version of ['before', 'after']) {
    const name = api + '/' + version
    const record = read(name + '.json')
    const { size, samples } = read(name + '-profile.json')
    assert.deepEqual(size, [1920, 1080])
    assert.deepEqual(record.errors, [])
    assert.equal(record.api, api)
    assert.equal(record.samples, samples.length)
    assert.ok(samples.length >= 90)
    assert.deepEqual(record.start.eye, [-0.47, 1.48, 9.3])
    assert.deepEqual(record.start.eye, record.end.eye)
    const times = samples.map((s) => s.ms).sort((a, b) => a - b)
    const gpu = samples.flatMap((s) => (s.gpu === null ? [] : [s.gpu]))
    const mean = sum(times) / times.length
    near(record.summary.ms, mean)
    near(record.summary.fps, 1000 / mean)
    near(record.summary.p95, times[Math.ceil(times.length * 0.95) - 1])
    near(record.summary.gpu, sum(gpu) / gpu.length)
    assert.equal(gpu.length, record.summary.gpuSamples)
    const weather = samples.filter((s) => 'cloud.map' in s.cpuPass).length
    const bytes = sum(record.payloads.map((p) => p.bytes))
    if (version === 'after') {
      const { start, end, full, clear, restore, missing, recovered, moved } = record
      const g = end.geometry
      assert.ok(weather > 0 && weather < samples.length / 4)
      assert.equal(record.openingFiles.length, 40)
      assert.equal(bytes, 1849209)
      assert.equal(g.requests, start.geometry.requests)
      assert.equal(g.resident, 40)
      assert.equal(g.selectedTriangles, 471784)
      assert.equal(g.sourceTriangles, 2223510)
      assert.ok(
        samples.every(
          ({ geometry: p }) => p.residentBytes + p.pendingBytes + p.stagedBytes <= p.budgetBytes,
        ),
      )
      assert.equal(full.resident, 56)
      assert.equal(full.selectedTriangles, g.sourceTriangles)
      assert.equal(clear.resident, 8)
      assert.ok(missing.failed && missing.fallbacks > restore.fallbacks)
      assert.equal(restore.selectedTriangles, recovered.selectedTriangles)
      assert.notEqual(moved.geometry.selectedTriangles, g.selectedTriangles)
      cuts.push([
        g.selectedTriangles,
        full.selectedTriangles,
        clear.selectedTriangles,
        restore.selectedTriangles,
        missing.selectedTriangles,
        recovered.selectedTriangles,
      ])
    } else {
      assert.equal(weather, samples.length)
      assert.equal(bytes, 2018640)
    }
    console.log(name, { intervals: samples.length, mean, fps: 1000 / mean, weather, bytes })
  }
}
assert.deepEqual(cuts[0], cuts[1])
