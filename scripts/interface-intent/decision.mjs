import assert from 'node:assert/strict'
import { verify } from './measure.mjs'
import { inputs } from './protocol.mjs'

function withinLimit(k, median, upper) {
  return (
    Number.isSafeInteger(k) && k >= 0 && Number.isSafeInteger(median) && median > 0 && median <= upper
  )
}

// P0/P1 compare two owners independently. P2 has one mixed input including
// the policy transition. Neither path may take a new upper limit from a candidate.
export function decide(reference, attempts) {
  return applyLimits(
    reference,
    attempts,
    (metrics) =>
      inputs.every((name) =>
        withinLimit(metrics?.[name]?.K, metrics?.[name]?.ownerNs?.median, reference.upperNs[name]),
      ) && metrics.K === metrics.recovery.K + metrics.purchase.K,
  )
}

// Supply verified archives and a separate functional verdict. An invalid
// baseline cannot open 04B, even when the reported excess is already zero.
export function decideP2({ quality, metrics: baseline }, attempts) {
  assert.equal(quality, 'pass')
  const upper = baseline?.upperNs
  assert.ok(Number.isSafeInteger(upper) && upper === baseline.elapsedNs?.max)
  const eligible = (metrics) => withinLimit(metrics?.K, metrics?.elapsedNs?.median, upper)
  assert.ok(eligible(baseline))
  return applyLimits(baseline, attempts, eligible)
}

// Apply the frozen 04A limits to a chronological record, without running any experiment.
function applyLimits(reference, attempts, eligible) {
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
    if (quality === 'pass' && eligible(metrics) && metrics.K < bestK) {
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
