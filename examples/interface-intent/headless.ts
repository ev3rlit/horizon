import assert from 'node:assert/strict'
import { demoScout, probeScout } from './scout.js'
import { demoShop, probeShop } from './shop.js'

// A single correctness sample for 04A. No stopwatch or sampling policy is hidden in the example.
function verifyReads(open: typeof probeScout | typeof probeShop) {
  const session = open()
  try {
    const before = session.stats()
    const results = Array.from({ length: 8 }, () => session.read())
    const after = session.stats()
    const first = results[0]
    for (const result of results) assert.deepEqual(result, first)
    const snapshot = 'observation' in first ? first.observation : first
    assert.equal(snapshot.condition, true)
    assert.equal(before.evaluatedCommit, snapshot.commit)
    assert.equal(after.evaluatedCommit, snapshot.commit)
    assert.equal(after.inputs, before.inputs)
    assert.equal(after.records, before.records)
    if ('ledger' in first) {
      assert.equal(first.ledger.requests, 1)
      assert.equal(first.ledger.spent.coin, 8)
      assert.equal(first.evaluation.verdict, 'met')
    } else {
      assert.equal(first.values.potions, 0)
      assert.equal(first.values.mana, 1)
    }
    return {
      run: snapshot.run,
      commit: snapshot.commit,
      reads: results.length,
      onCommit: before.commitEvaluations,
      afterReads: after.commitEvaluations,
      excess: Math.max(0, after.commitEvaluations - 1),
      records: after.records,
    }
  } finally {
    session.close()
  }
}

const mode = process.argv[2] ?? 'demo'
if (mode === 'demo') {
  console.log(JSON.stringify({ recovery: demoScout(), purchase: demoShop() }, null, 2))
} else if (mode === 'probe') {
  console.log(
    JSON.stringify({ recovery: verifyReads(probeScout), purchase: verifyReads(probeShop) }, null, 2),
  )
} else {
  throw new Error('Expected demo or probe')
}
