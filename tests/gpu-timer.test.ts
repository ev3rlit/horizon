import assert from 'node:assert/strict'
import test from 'node:test'
import { elapsedMilliseconds } from '../src/three/queue-timer'

test('Queue timestamps retain sub-millisecond precision beyond Number.MAX_SAFE_INTEGER', () => {
  const start = 2n ** 62n
  assert.equal(elapsedMilliseconds(start, start + 3123456n), 3.123456)
})

test('A missing, reversed or unresolvable GPU interval is not a measured duration', () => {
  for (const [start, end] of [
    [0n, 5n],
    [5n, 0n],
    [5n, 4n],
    [5n, 5n],
  ])
    assert.equal(elapsedMilliseconds(start, end), null)
})
