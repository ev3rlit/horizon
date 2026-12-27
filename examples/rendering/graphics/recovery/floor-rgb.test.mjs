import assert from 'node:assert/strict'
import test from 'node:test'
import { corrected, describe, inspectRGB } from './floor-rgb.mjs'

test('the sparse change ledger moves a channel exactly once between error bins', () => {
  const a = Array(256).fill(0)
  a[0] = 98
  a[1] = 1
  a[86] = 1
  assert.deepEqual(describe(a), { n: 100, mean: 0.87, p95: 0, p99: 1, max: 86, over8: 1 })
  const b = corrected(a, [3, 31, 117, 31])
  assert.deepEqual(describe(b), { n: 100, mean: 0.01, p95: 0, p99: 0, max: 1, over8: 0 })
  assert.throws(() => corrected(b, [1, 31, 117, 31]))
  assert.throws(() => corrected(a, [1, 0, 0, 1, 1, 5, 5, 4]))
  assert.throws(() => corrected(a, [0, 1, 5]))
})
for (const api of ['webgpu', 'webgl2']) {
  test('all-channel moving errors and the saved example frames on ' + api, () => {
    const { moving, initial, reverse, advance, all } = inspectRGB(api)
    assert.equal(all.limited.n, 20736000)
    assert.equal(moving.spatial.n, 64 * 320 * 180 * 3)
    assert.deepEqual([moving.spatial.p95, moving.history.p95, moving.limited.p95], [4, 10, 9])
    assert.deepEqual([advance.history.p99, advance.limited.p99], [34, 29])
    assert(moving.spatial.mean < moving.limited.mean && moving.limited.mean < moving.history.mean)
    assert.deepEqual(reverse.limited, reverse.history)
    assert.deepEqual(initial.limited, initial.history)
  })
}
