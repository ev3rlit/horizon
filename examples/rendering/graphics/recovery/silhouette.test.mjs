import assert from 'node:assert/strict'
import test from 'node:test'
import { classify } from './support.mjs'
import { fullFrame } from './silhouette.mjs'

test('the reference includes every corner and exposes a local failure despite a passing RGB change', () => {
  const gpu = fullFrame('webgpu')
  const gl = fullFrame('webgl2')
  assert.deepEqual(gl, gpu)
  for (const mode of ['taa', 'up']) {
    const { baseline, first, trailing } = gpu[mode]
    assert.deepEqual(trailing.covered, baseline.covered)
    assert.deepEqual(trailing.uncovered, first.uncovered)
    assert.equal(trailing.worsenedFront, mode === 'taa' ? 1092 : 2100)
    assert.equal(trailing.outside + trailing.still, 0)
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

test('jitter exposes foreground one frame early at the receding edge', () => {
  const gpu = classify('webgpu')
  assert.deepEqual(gpu, classify('webgl2'))
  for (const id of ['taa', 'up']) {
    const { front, clear } = gpu[id]
    assert.equal(front.n, id === 'taa' ? 1092 : 2100)
    assert.equal(front.n, front.backward)
    assert.equal(front.n, front.edge)
    assert.equal(front.n, front.earlier)
    assert.equal(front.inside + front.ambiguous, 0)
    assert(clear.forward > 0 && clear.edge < clear.n)
  }
})
