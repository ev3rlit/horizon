import { test } from 'node:test'
import assert from 'node:assert/strict'
import { schedule } from './comparison-v5'

test('v5 sends a mirrored native pointer schedule with one release at 1260 ms', () => {
  const forward = schedule(1580, 2080)
  const back = schedule(2080, 1580)
  assert.equal(forward.length, 52)
  assert.equal(forward[0].type, 'mousePressed')
  assert.deepEqual(forward.at(-1), { type: 'mouseReleased', value: 2080, at: 1260 })
  for (const [i, event] of forward.entries()) {
    assert.equal(event.at, back[i].at)
    assert.equal(event.value + back[i].value, 3660)
    if (i > 0 && i <= 50) {
      assert.equal(event.type, 'mouseMoved')
      assert.equal(event.at, i * 25)
      assert.equal(event.value, 1580 + i * 10)
    }
  }
  assert.throws(() => schedule(2040, 1580))
  assert.throws(() => schedule(1580, 1580))
})
