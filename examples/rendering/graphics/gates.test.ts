import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DayRow } from './page'
import { completeDay } from './gates'

test('a rejected GPU time may be examined but cannot be upgraded to pass or hide an incomplete replay', () => {
  const rounds = ['warmup', 'cost', 'cost', 'cost', 'cost', 'capture'].map((role) => ({
    role,
    sequence: Array.from(
      { length: 31 },
      (_, seq) => ({ seq, revision: seq * 2 + 1, timing: { gpu: null, missing: 'range' } }) as DayRow,
    ),
  }))
  assert.ok(completeDay('half-1', { pass: false, valid: 0, rounds }))
  assert.equal(completeDay('half-1', { pass: true, valid: 0, rounds }), false)
  assert.equal(completeDay('half-1', { pass: true, valid: 120, rounds }), false)
  assert.equal(completeDay('cells', { pass: false }), false)
  rounds[1].sequence.pop()
  assert.equal(completeDay('half-1', { pass: false, valid: 0, rounds }), false)
})
