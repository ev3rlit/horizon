import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PreviewResolution } from '../src/engine/preview'

function trace(scale: number) {
  const policy = new PreviewResolution()
  let t = 0
  assert.equal(policy.sample(scale, t), scale)
  return {
    policy,
    run(n: number, dt: number) {
      for (let i = 0; i < n; i++) policy.sample(scale, (t += dt))
      return policy.scale
    },
  }
}
test('Navigation preview rejects isolated stalls, holds normal 30 Hz cadence and never exceeds the request', () => {
  for (const scale of [0.4, 0.5, 0.65, 0.75, 1, 1.25, 2]) {
    const { run, policy } = trace(scale)
    assert.equal(run(12, 1000 / 30), scale)
    assert.equal(run(1, 2500), scale)
    assert.equal(run(112, 16), scale)
    assert.equal(run(4, 51), scale)
    assert.equal(run(1, 22), scale)
    assert.equal(run(40, 33.333), scale)
    assert.equal(policy.reduced, false)
  }
})
test('Only sustained missed intervals lower resolution. A pause, edit or new timeline clears the history', () => {
  const { run, policy } = trace(2)
  assert.equal(run(5, 39), 1)
  assert.ok(policy.reduced)
  assert.equal(run(7, 100), 1)
  assert.equal(run(1, 100), 0.75)
  assert.equal(run(8, 100), 0.5)
  assert.equal(run(25, 70), 0.5)
  assert.equal(policy.reset(2), 2)
  assert.equal(policy.sampling, false)
  assert.equal(run(5, 70), 2)
  assert.equal(run(1, 70), 1)
  assert.equal(policy.sample(0.65, 20000), 0.65)
  assert.equal(policy.sample(0.65, 0), 0.65)
  assert.equal(policy.reduced, false)
  assert.equal(trace(0.4).run(80, 200), 0.4)
  assert.equal(trace(0.5).run(80, 200), 0.5)
  assert.equal(trace(0.65).run(80, 200), 0.5)
})
test('A fast interval must be sustained before raising quality and a failed promotion increases the delay', () => {
  const { run } = trace(0.93)
  assert.equal(run(5, 50), 0.75)
  assert.equal(run(47, 20), 0.75)
  assert.equal(run(1, 20), 0.93)
  assert.equal(run(8, 40), 0.75)
  assert.equal(run(242, 16), 0.75)
  assert.equal(run(1, 16), 0.93)
  assert.equal(run(300, 16), 0.93)
})
