import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectSky, isolated, judgeSky } from './sky-check.mjs'

test('a sky outlier must differ from all four neighbours on the same side of the threshold', () => {
  const bytes = Buffer.alloc(320 * 180 * 3, 40)
  const k = 3 * (320 * 4 + 146)
  bytes.fill(46, k, k + 3)
  assert.equal(isolated(bytes).count, 0)
  bytes.fill(47, k, k + 3)
  assert.equal(isolated(bytes).count, 1)
  bytes.fill(33, k, k + 3)
  assert.equal(isolated(bytes).count, 1)
  bytes.fill(26, k + 3, k + 6)
  assert.equal(isolated(bytes).worst.x, 147)
  assert.equal(isolated(bytes).count, 1)
})
for (const api of ['webgpu', 'webgl2'])
  test(api + ' isolates a stale thin feature on sky at a scale change', () => {
    const r = inspectSky(api, 'sky')
    assert.deepEqual(r.values.slice(29, 31), [1, api === 'webgpu' ? 488 : 487])
    assert.equal(r.count, api === 'webgpu' ? 6269 : 6266)
    assert.equal(r.peak.gap, 47.75)
    assert.equal(r.errors.n, 98280)
    assert.equal(r.details[2].currentGreen, 7848)
    assert.equal(r.details[2].storedGreen, 2494)
    assert.equal(r.details[2].kept, 0.921875)
    assert.deepEqual(
      r.integrated.up.map((e) => e.count),
      [1, 447],
    )
  })

test('the sky fix must preserve every opaque pixel as well as both quality thresholds', () => {
  const before = { count: 400, peak: { gap: 32 }, errors: { p95: 7 } }
  const after = { count: 100, peak: { gap: 24 }, errors: { p95: 7 } }
  const rgb = { opaque: 10000, changedOpaque: 0, p99: 1, mean: 0.25 }
  assert(judgeSky(before, after, rgb).pass)
  for (const change of [{ changedOpaque: 1 }, { p99: 2 }, { mean: 0.251 }, { opaque: 0 }])
    assert(!judgeSky(before, after, { ...rgb, ...change }).pass)
  for (const change of [{ count: 101 }, { peak: { gap: 24.1 } }, { errors: { p95: 7.1 } }])
    assert(!judgeSky(before, { ...after, ...change }, rgb).pass)
})

for (const api of ['webgpu', 'webgl2'])
  test(api + ' preserves the negative screen result when removing all sky locks', () => {
    const r = inspectSky(api, 'skyGeometry')
    assert.equal(r.count, 0)
    assert.equal(r.peak.gap, 3)
    assert.equal(r.rgb.changedOpaque, 0)
    assert.equal(r.rgb.p99, 9)
    assert.deepEqual(r.verdict, { peaks: true, light: true, image: false, pass: false })
  })

for (const api of ['webgpu', 'webgl2'])
  test(api + ' removes isolated cloud samples and preserves both histories and opaque pixels', () => {
    const r = inspectSky(api, 'skyLimited')
    assert.deepEqual(r.verdict, { peaks: true, light: true, image: true, pass: true })
    assert.equal(r.count, 4)
    assert.equal(r.peak.gap, 6.75)
    assert.equal(r.rgb.opaque, 1675753)
    assert.equal(r.rgb.changedOpaque, 0)
    assert.equal(r.rgb.p99, 0)
    assert.equal(r.details[2].kept, 0.921875)
    assert.equal(r.details[2].storedGreen, 2494)
    assert.equal(r.details[2].display, 161.25)
  })
