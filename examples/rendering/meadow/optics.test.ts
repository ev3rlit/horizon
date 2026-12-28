import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { optics } from './optics'
import { vantage } from './camera'

test('a stationary view uses the same pixel and translation reuses only the directional dome', () => {
  const read = optics()
  const p = vantage(1)
  assert.deepEqual(read(p), { generation: 0, cache: 1, fixed: 0 })
  assert.deepEqual(read({ ...p }), { generation: 0, cache: 1, fixed: 1 })
  for (const axis of ['x', 'z', 'height'] as const) {
    p[axis] += 0.00001
    assert.deepEqual(read(p), { generation: 0, cache: 1, fixed: 0 })
    assert.equal(read(p).fixed, 1)
  }
})
test('a turn always shades from this frame and refreshes once, including after returning to a prior orientation', () => {
  const a = optics(),
    b = optics()
  const p = vantage(3)
  a(p)
  for (let i = 0; i < 43; i++) {
    p.yaw += 0.004
    assert.deepEqual(a(p), { generation: 0, cache: 0, fixed: 0 })
  }
  p.x += 1
  assert.deepEqual(a(p), { generation: 1, cache: 1, fixed: 0 })
  assert.deepEqual(a(p), { generation: 1, cache: 1, fixed: 1 })
  assert.deepEqual(b(p), { generation: 0, cache: 1, fixed: 0 })
  const original = p.pitch
  p.pitch -= 0.14
  assert.equal(a(p).cache, 0)
  p.pitch = original
  assert.equal(a(p).cache, 0)
  assert.deepEqual(a(p), { generation: 2, cache: 1, fixed: 1 })
  assert.deepEqual(b(p), { generation: 0, cache: 1, fixed: 1 })
})
