import assert from 'node:assert/strict'
import { verify } from './measure.mjs'
import { inputs } from './protocol.mjs'

// Apply the frozen 04A limits to a chronological record, without running any experiment.
// The functional verdict comes from the P0/P1 tests and review, never from speed alone.
export function decide(reference, attempts) {
  const { upperNs } = reference
  let best = 0
  let bestK = reference.K
  let used = 0
  let stalled = 0
  let reason = bestK === 0 ? 'complete' : 'continue'
  for (const { quality, metrics } of attempts) {
    assert.equal(reason, 'continue', 'Attempt after the stopping condition')
    assert.ok(['pass', 'fail', 'unsafe'].includes(quality))
    used++
    const eligible =
      quality === 'pass' &&
      inputs.every((name) => {
        const median = metrics?.[name]?.ownerNs?.median
        const k = metrics?.[name]?.K
        return (
          Number.isSafeInteger(median) &&
          median > 0 &&
          median <= upperNs[name] &&
          Number.isSafeInteger(k) &&
          k >= 0
        )
      }) &&
      metrics.K === metrics.recovery.K + metrics.purchase.K
    if (eligible && metrics.K < bestK) {
      best = used
      bestK = metrics.K
      stalled = 0
    } else stalled++
    if (quality === 'unsafe') reason = 'unsafe'
    else if (bestK === 0) reason = 'complete'
    else if (stalled === 2) reason = 'stalled'
    else if (used === 3) reason = 'limit'
  }
  return { reason, used, stalled, best, bestK, upperNs }
}

if (process.argv[1] === import.meta.filename) {
  const reference = verify()
  const attempts = process.argv.slice(2).map((quality, i) => {
    if (quality !== 'pass') return { quality }
    const stage = '04b-' + (i + 1)
    try {
      return { quality, metrics: verify(stage) }
    } catch (error) {
      console.error(stage, 'missing or invalid measurement:', error.message)
      return { quality: 'fail' }
    }
  })
  console.log(decide(reference, attempts))
}
