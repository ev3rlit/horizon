import test from 'node:test'
import assert from 'node:assert/strict'
import { trace } from './structural-trace.ts'

test('A game restored between structural edits continues exactly like the uninterrupted one', () => {
  for (let seed = 0; seed < 40; seed++) {
    const live = trace(seed)
    const restored = trace(seed, { restoreAt: 12 })
    for (const [step, record] of restored.records.entries())
      assert.deepEqual(record, live.records[step], `seed ${seed}, step ${step}`)
  }
})
