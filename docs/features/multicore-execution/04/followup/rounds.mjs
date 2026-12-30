// Offline reconstruction of domain events. No sessions, workers, clocks or
// engine execution. Verify both reference histories before joining by tick.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { decide, initial } from '../../../../../examples/multi-world-runtime/lab/settlement.ts'
import { canonical } from '../canonical.mjs'
import { digest } from '../common.mjs'

const args = process.argv.slice(2)
assert(args.length === 1 && ['--save', '--check'].includes(args[0]))
const root = import.meta.dirname
function read(id) {
  const doc = JSON.parse(gunzipSync(readFileSync(join(root, 'data', 'P0_node_' + id + '.json.gz'))))
  assert.equal(doc.cfg.id, id)
  assert(doc.complete && doc.mode === 'AA')
  assert.deepEqual([doc.cfg.n, doc.cfg.warm, doc.cfg.count, doc.pairs.length], [10, 20, 100, 5])
  return doc.pairs.flatMap((p) => [p.A, p.B])
}
const serial = read('worldAuto-10-4-unsupported')
const sync = read('sync-10-0')
const owners = serial[0].placement.owners.map((o) => o.world)
const rows = (v) => [v.store, ...v.people, ...v.patches, ...v.plots, ...v.traffic]
const seed = initial()
for (let tick = 1; tick <= 86; tick++) decide(seed, tick, [])
const final = owners.map(({ id, generation }, i) => {
  assert.equal(id, 'Village' + (i + 1))
  return { id, generation, tick: 86, state: structuredClone(seed), log: [] }
})
const history = [],
  counts = []
for (let i = 0; i < 120; i++) {
  const events = []
  let changed = 0,
    active = 0
  const tick = 87 + i
  for (const branch of final) {
    const { id, state, log } = branch
    const before = rows(structuredClone(state))
    if (!i) state.store.key = Number(id.slice('Village'.length))
    const records = []
    active += state.people.filter((p) => p.until <= tick).length
    decide(state, tick, records)
    changed += rows(state).filter((row, j) =>
      Object.keys(row).some((k) => row[k] !== before[j][k]),
    ).length
    assert(log.length < 512)
    log.push(...records)
    events.push(...records.map((decision) => ({ id, decision })))
    branch.tick = tick
  }
  history.push(events)
  if (i >= 20)
    counts.push({
      round: i - 19,
      tick,
      commit: serial[0].commits[i],
      active,
      changed,
      decisions: events.length,
    })
}
const hash = await digest(canonical(final))
const oracle = await digest({ history, final, observed: [] })
for (const [group, arms] of Object.entries({ serial, sync })) {
  for (const arm of arms) {
    assert.deepEqual(
      arm.ticks,
      Array.from({ length: 120 }, (_, i) => 87 + i),
    )
    if (group === 'sync') assert.equal(arm.hash, hash)
    else {
      assert.equal(arm.oracle, oracle)
      assert.deepEqual(
        arm.placement.owners.map((o) => o.world),
        owners,
      )
      assert.deepEqual(
        arm.commits,
        Array.from({ length: 120 }, (_, i) => 89 + i),
      )
      assert(arm.timing.every((t) => t.packets.length === 0))
    }
  }
  const sorted = (xs) => xs.toSorted((a, b) => a - b)
  const boundaries = arms.map((a) => sorted(a.elapsed)[94])
  for (const [i, r] of counts.entries()) {
    const sample = arms.map((a) => a.elapsed[i])
    const ordered = sorted(sample)
    r[group + '_us'] = (ordered[4] + ordered[5]) / 2
    r[group + '_tail'] = sample.filter((x, j) => x >= boundaries[j]).length
    r[group + '_top2'] = sample.filter((x, j) => x >= sorted(arms[j].elapsed)[98]).length
  }
}
const path = join(root, 'tables', 'villages.tsv')
const tsv = [
  Object.keys(counts[0]),
  ...counts.map((r) => Object.values(r).map((x) => Number(x.toFixed(4)))),
]
  .map((r) => r.join('\t') + '\n')
  .join('')
if (args[0] === '--save' && !existsSync(path)) writeFileSync(path, tsv, { flag: 'wx' })
assert.equal(readFileSync(path, 'utf8'), tsv)
console.log('villages', counts.length, 'rounds, sync final', hash, 'serial reference', oracle)
