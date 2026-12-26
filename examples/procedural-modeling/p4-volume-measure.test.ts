import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeVolumes } from './p4-volume-measure.js'

// Synthetic ledger only. Functional tests must not launch a measurement process.
function ledger() {
  return Array.from({ length: 6 }, (_, i) => {
    const spacing = i % 2 === 0 ? 0.125 : 0.0625
    return {
      attempt: i + 1,
      spacing,
      status: 'complete' as 'complete' | 'running' | 'failed',
      facts: {
        vertices: 10,
        triangles: 16,
        volume: 4,
        spacing,
        error: 0,
        errorVertex: 0,
        volumeError: spacing,
        pin: ['face', String(spacing)],
        rays: [1, 1, 1, 1, 1, 1],
        ms: 10 + i,
        peakBytes: 1024 + i,
      },
    }
  })
}
test('P4 CPU trial records reserve all six ordered slots and never replenish a failed attempt', () => {
  const list = ledger()
  assert.equal(summarizeVolumes(list.slice(0, 5)), undefined)
  assert.deepEqual(summarizeVolumes(list)![0].ms, { min: 10, median: 12, max: 14 })
  assert.throws(() => summarizeVolumes([...list, list[0]]), /limit/)
  for (const invalid of ['running', 'failed'] as const) {
    list[2].status = invalid
    assert.throws(() => summarizeVolumes(list), /interrupted/)
  }
})
test('P4 CPU limits, pin and volume error criteria are checked before the next grid', () => {
  for (const change of [
    { ms: 30001 },
    { peakBytes: 2 ** 30 + 1 },
    { pin: ['different'] },
    { volumeError: 1 },
  ]) {
    const list = ledger()
    Object.assign(list[3].facts, change)
    assert.throws(() => summarizeVolumes(list))
  }
})
