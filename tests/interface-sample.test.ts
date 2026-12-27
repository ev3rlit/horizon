import assert from 'node:assert/strict'
import test from 'node:test'
import { checkP2Sample, runP2Sample } from '../scripts/interface-bound/p2-sample.js'

test('P2 · sixteen authorized reads across real adapters and four distinct policy scopes', async () => {
  const sample = await runP2Sample()
  assert.deepEqual(sample.buildsByScope, { 'Ada/0': 1, 'Bo/0': 1, 'Ada/1': 1, 'Bo/1': 1 })
  assert.equal(sample.excess, 0)
  assert.deepEqual(
    sample.trace.map((row) => row.builds),
    [1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0],
  )
  assert.throws(() => checkP2Sample({ ...sample, trace: sample.trace.slice(1) }))
  const mixed = structuredClone(sample)
  mixed.trace[9].subject = 'Ada'
  assert.throws(() => checkP2Sample(mixed))
  const stale = structuredClone(sample)
  stale.trace[8].builds = 0
  stale.stats.builds--
  assert.throws(() => checkP2Sample(stale), /missing initial projection/)
  assert.throws(() => checkP2Sample({ ...sample, stats: { ...sample.stats, checks: 15 } }))
  assert.throws(() => checkP2Sample({ ...sample, outputs: { ...sample.outputs, mcpContent: 3 } }))
})
