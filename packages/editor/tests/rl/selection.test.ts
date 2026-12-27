import test from 'node:test'
import assert from 'node:assert/strict'
import { ordered, pair, pin, select, reconcile, latest } from '../../src/rl/workspace/selection'

const transition = (key: string, slot: string, decision: number, generation = 1, sessionRef = 's') => ({
  key,
  slot,
  decision,
  generation,
  sessionRef,
})
const rows = ordered([
  transition('B2', 'B', 2),
  transition('B1', 'B', 1),
  transition('A1', 'A', 1),
  transition('A2', 'A', 2),
  transition('tail', 'A', 0, 5),
])
test('P1-C · pinning one side survives generation changes and another session reusing slot A', () => {
  assert.deepEqual(
    rows.map((r) => r.key),
    ['A1', 'B1', 'A2', 'B2'],
  )
  const pinned = pin(pair('A1', true), 0)
  const observed = select(pinned, 'B1', 'follow')
  assert.deepEqual(reconcile(observed, rows).views, ['A1', 'B2'])
  const next = [...rows, transition('A3', 'A', 1, 2), transition('other', 'A', 1, 2, 'another')]
  assert.deepEqual(reconcile(pinned, next).views, ['A1', 'A3'])
  assert.deepEqual(latest(pinned, 0, next).views, ['A3', 'A1'])
  assert.deepEqual(reconcile(pinned, [transition('other', 'A', 1, 2, 'another')]).views, ['A1', 'A1'])
})
test('P1-C · browsing a pair does not jump on a live event, nor does a double pin', () => {
  const initial = select(pair('A2', true), 'B1')
  assert.deepEqual(reconcile(initial, rows).views, ['B1', 'B1'])
  const both = pin(pin(initial, 1), 0)
  assert.strictEqual(select(both, 'A2'), both)
  assert.deepEqual(select(pin(both, 1), 'A2').views, ['B1', 'A2'])
})
