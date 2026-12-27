import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectSky, isolated } from './sky-check.mjs'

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
