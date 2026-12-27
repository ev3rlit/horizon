import assert from 'node:assert/strict'
import test from 'node:test'
import { fullFrame } from './silhouette.mjs'

test('the reference includes every corner and exposes a local failure despite a passing RGB change', () => {
  const gpu = fullFrame('webgpu', true)
  const gl = fullFrame('webgl2', true)
  assert.deepEqual(gl, gpu)
  for (const mode of ['taa', 'up']) {
    const { baseline, first } = gpu[mode]
    assert.equal(baseline.all.n, 320 * 180 * 240)
    assert.equal(baseline.changed, 0)
    assert.equal(first.covered.n, 60984)
    assert.equal(first.uncovered.n, 61236)
    assert.equal(first.worsenedFront, mode === 'taa' ? 2436 : 3948)
    assert.equal(first.worsenedFront, first.front)
    assert(first.uncovered.mean < baseline.uncovered.mean)
    assert(first.covered.mean > baseline.covered.mean)
    assert.equal(first.outside + first.still, 0)
  }
})
