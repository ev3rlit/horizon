// Offline only. Both historical families used the same owner workload but different P2 protocols.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { base, hash, inputs } from './protocol.mjs'
import { verify } from './measure.mjs'
import { verify as verifyP2 } from './p2-protocol.mjs'
import { decide, decideP2 } from './decision.mjs'

// The 03 handoff includes unstaged files. Pin the six original summaries, which in turn
// commit to the bytes of each context and all 50 run files. No later trial can move a cap.
const expected = {
  source: {
    '04a': '64ea7f725ff62cee28a24d57eff119db4612650d3b104f5588dc7f53590d8075',
    '04b-1': '29c24475b3cfd4b881ee1e5e5e2c5bf9b04a3d0551a0cbda0c9b000ead7bfbfe',
    'p2-04a': '3533904188a80eb39d8a88f1240356c713ad8dee75127f76e94f80b38d0d6681',
  },
  bound: {
    '04a': 'a977b85d0d99152df4a1cbc29639dc89d9760a66689fb8bba9b0902d0415053c',
    '04b-1': '43c27b0317dc19cd461f1347dde161821fa1073d8e09e74d1d7b653e32dfb3e2',
    'p2-04a': '8f973fa44122f239a40e5d5b916730bd21b2077231c076b105bd9e2751c8dc6d',
  },
}

export function distribution(p95) {
  assert.equal(p95.length, 5)
  for (const value of p95) assert.ok(Number.isSafeInteger(value) && value > 0)
  const [min, , median, , max] = p95.toSorted((a, b) => a - b)
  return { p95, median, min, max, range: max - min }
}

// Check the original validators against a second derivation from request-level increments.
// The sixth largest of 100 is the nearest-rank 95th percentile, including ties.
function crosscheck(dir, family, stage, summary) {
  const mixed = stage === 'p2-04a'
  const names = ['context.json', 'summary.json']
  const pids = new Set()
  const result = {}
  for (const input of mixed ? ['p2'] : inputs) {
    const p95 = [],
      excess = []
    for (let run = 1; run <= 5; run++) {
      const file = (mixed ? 'run' : input) + '-' + run + '.jsonl'
      names.push(file)
      const [header, ...rows] = readFileSync(join(dir, file), 'utf8')
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line))
      assert.equal(header.run, run)
      assert.ok(!pids.has(header.pid))
      pids.add(header.pid)
      assert.equal(rows.length, 110)
      const times = []
      let extra = 0
      for (const [i, row] of rows.entries()) {
        assert.equal(mixed ? row.index : row[0], i)
        if (i < 10) continue
        if (!mixed) {
          assert.equal(row[3], 1)
          assert.equal(row[4], stage === '04a' ? 9 : 1)
          extra += row[4] - 1
          times.push(row[8])
        } else {
          const counts = [0, 0, 0, 0]
          const increments = family === 'bound' ? row.trace.map((r) => r.builds) : row.builds
          // Each block of eight alternates Ada and Bo, then the policy version advances.
          for (const [j, n] of increments.entries()) counts[2 * Math.floor(j / 8) + (j % 2)] += n
          assert.deepEqual(counts, [1, 1, 1, 1])
          for (const count of counts) extra += count - 1
          times.push(family === 'bound' ? row.readsNs : row.elapsedNs)
        }
      }
      assert.equal(times.length, 100)
      p95.push(times.sort((a, b) => b - a)[5])
      excess.push(extra)
    }
    const ns = distribution(p95)
    const K = excess.reduce((a, b) => a + b, 0)
    const data = mixed ? summary : summary[input]
    assert.deepEqual(ns, mixed ? (data.elapsedNs ?? data.readsNs) : data.ownerNs)
    assert.deepEqual(excess, data.excessByRun ?? data.excess)
    assert.equal(K, data.K)
    if (stage !== '04b-1') assert.equal(mixed ? data.upperNs : summary.upperNs[input], ns.max)
    result[input] = { K, excess, ns }
  }
  assert.deepEqual(readdirSync(dir).sort(), names.sort())
  return result
}

export async function archives() {
  const { verify: verifyBound } = await import('../interface-bound/verify.mjs')
  const result = {}
  for (const family of ['source', 'bound']) {
    const stages = {}
    for (const [stage, digest] of Object.entries(expected[family])) {
      const dir = join(base, family === 'source' ? '' : 'bound', stage)
      assert.equal(hash(readFileSync(join(dir, 'summary.json'))), digest, dir)
      const summary =
        family === 'bound' ? verifyBound(stage) : stage === 'p2-04a' ? verifyP2() : verify(stage)
      stages[stage] = crosscheck(dir, family, stage, summary)
    }
    const owners = (stage) => ({
      ...Object.fromEntries(inputs.map((name) => [name, { K: stage[name].K, ownerNs: stage[name].ns }])),
      K: stage.recovery.K + stage.purchase.K,
    })
    const upperNs = Object.fromEntries(inputs.map((name) => [name, stages['04a'][name].ns.max]))
    const owner = decide({ ...owners(stages['04a']), upperNs }, [
      { quality: 'pass', metrics: owners(stages['04b-1']) },
    ])
    const reads = stages['p2-04a'].p2
    const p2 = decideP2(
      { quality: 'pass', metrics: { K: reads.K, elapsedNs: reads.ns, upperNs: reads.ns.max } },
      [],
    )
    assert.equal(owner.reason, 'complete')
    assert.equal(p2.reason, 'complete')
    result[family] = { digests: expected[family], stages, owner, p2 }
  }
  return result
}
if (import.meta.main) console.log(JSON.stringify(await archives(), null, 2))
