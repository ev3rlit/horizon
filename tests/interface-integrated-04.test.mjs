import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { base, json } from '../scripts/interface-intent/protocol.mjs'
import { distribution } from '../scripts/interface-intent/integrated-archives.mjs'
import {
  baseline,
  checkWork,
  compareTransports,
  decision,
  file,
  order,
  root,
} from '../scripts/interface-intent/integrated-protocol.mjs'

const history = json(join(root, 'historical.json'))
const controls = {
  panels: json(join(base, 'p3-03/panels.json')),
  comparison: json(join(base, 'integrated-03/comparison.json')),
  markers: json(join(base, 'integrated-03/markers.json')),
}
const sample = (result, index = 0) => ({ index, result, setupNs: 1, elapsedNs: 1, finishNs: 1 })

test('04 schedules a single set per input and keeps the owner pair interleaved', () => {
  assert.equal(order.length, 35)
  assert.equal(new Set(order.map(file)).size, 35)
  assert.deepEqual(
    order.slice(15, 25).map((row) => row.input),
    Array(5).fill(['recovery', 'purchase']).flat(),
  )
  for (const name of new Set(order.map((row) => row.input)))
    assert.deepEqual(
      order.filter((row) => row.input === name).map((row) => row.run),
      [1, 2, 3, 4, 5],
    )
})

test('04 uses rank 95 of 100, excludes all warmups from time and work, and preserves each run', () => {
  const extra = structuredClone(controls.markers)
  extra.frames[4].occludedCommands = 2
  extra.occludedCommands = 2
  const runs = [8, 2, 4, 3, 5].map((scale, i) => ({
    input: 'markers',
    run: i + 1,
    pid: 100 + i,
    initNs: 1,
    rows: Array.from({ length: 110 }, (_, j) => ({
      ...sample(j < 10 || (i === 1 && j === 10) ? extra : controls.markers, j),
      elapsedNs: j < 10 ? 10000 : (110 - j) * scale,
    })),
  }))
  const result = baseline('markers', runs)
  assert.equal(result.K, 2)
  assert.deepEqual(result.excess, [0, 2, 0, 0, 0])
  assert.deepEqual(result.elapsedNs, {
    p95: [760, 190, 380, 285, 475],
    median: 380,
    min: 190,
    max: 760,
    range: 570,
  })
  assert.equal(result.upperNs, 760)
  assert.throws(() => baseline('markers', runs.slice(0, 4)))
  runs[0].pid = runs[4].pid
  assert.throws(() => baseline('markers', runs))
  runs[0].pid = 100
  runs[0].rows[0].index = 1
  assert.throws(() => baseline('markers', runs))
  runs[0].rows[0].index = 0
  runs[0].rows.pop()
  assert.throws(() => baseline('markers', runs))
})

test('04 counts extra move and sort work without charging legitimate edits or the damage control', () => {
  const { panels, comparison } = structuredClone(controls)
  assert.equal(checkWork('panels', sample(panels), 0), 0)
  panels.moves[7].delta = panels.moveGenerations = 1
  panels.moves[7].generations++
  panels.edit.generations++
  assert.equal(checkWork('panels', sample(panels), 0), 1)
  panels.edit.delta = panels.editGenerations = 0
  assert.throws(() => checkWork('panels', sample(panels), 0))
  comparison.rows[7].delta = comparison.sortSimulations = 3
  comparison.rows[7].simulations += 3
  assert.equal(checkWork('comparison', sample(comparison), 0), 3)
  comparison.rows[6].delta = -1
  assert.throws(() => checkWork('comparison', sample(comparison), 0))
})

test('04 fails closed on a stale approval, lost re-evaluation or skipped occluded updates even when K is zero', () => {
  const { panels, comparison, markers } = structuredClone(controls)
  panels.stale = 'accepted'
  comparison.changedInput.reevaluations = 0
  markers.frames[6].observations = 100
  for (const [key, value] of Object.entries({ panels, comparison, markers }))
    assert.throws(() => checkWork(key, sample(value), 0))
})

test('04 applies each original cap to the current median and carries historical attempts forward', () => {
  const at = (n) => distribution([n, n + 100, n, n - 1, n])
  const fresh = { K: 0, elapsedNs: at(50), upperNs: 150 }
  const data = {
    recovery: { K: 0, ownerNs: at(history.source.owner.upperNs.recovery) },
    purchase: { K: 0, ownerNs: at(history.source.owner.upperNs.purchase) },
    'p2-source': { K: 0, elapsedNs: at(history.source.p2.upperNs) },
    'p2-bound': { K: 0, readsNs: at(history.bound.p2.upperNs) },
    panels: fresh,
    comparison: fresh,
    markers: fresh,
  }
  const complete = decision(data, history)
  assert.equal(complete.next, '05')
  assert.equal(complete.changes, 0)
  assert.equal(complete.history.source.owner.used, 1)
  assert.equal(complete.history.bound.p2.used, 0)
  data.recovery.ownerNs = at(history.source.owner.upperNs.recovery + 1)
  data['p2-bound'].readsNs = at(history.bound.p2.upperNs + 1)
  data.comparison = { ...fresh, K: 1 }
  const failed = decision(data, history)
  assert.equal(failed.next, '04')
  assert.deepEqual(failed.failed, ['recovery', 'p2-bound', 'comparison'])
  assert.throws(() => decision({ ...data, markers: { ...fresh, upperNs: 999 } }, history))
  assert.throws(() => decision({ ...data, panels: undefined }, history))
})

test('04 stops on completion before a time-only repair can count as a K stall', () => {
  const at = (n) => distribution([n, n, n, n, n])
  const original = {
    history,
    K: 0,
    failed: ['p2-source'],
    checks: {
      'p2-source': { K: 0, within: false, pass: false },
      'p2-bound': { K: 0, within: true, pass: true },
    },
  }
  const pass = {
    number: 1,
    quality: 'pass',
    metrics: {
      'p2-source': { K: 0, elapsedNs: at(history.source.p2.upperNs) },
      'p2-bound': { K: 0, readsNs: at(history.bound.p2.upperNs) },
    },
  }
  const repaired = compareTransports(original, [pass])
  assert.deepEqual(
    [repaired.reason, repaired.stalled, repaired.bestK, repaired.used, repaired.next],
    ['complete', 0, 0, 1, '05'],
  )
  assert.throws(() => compareTransports(original, [pass, pass]))
  assert.throws(() => compareTransports({ ...original, failed: [] }, [pass]))
  const slow = structuredClone(pass)
  slow.metrics['p2-bound'].readsNs = at(history.bound.p2.upperNs + 1)
  assert.equal(compareTransports(original, [slow]).reason, 'continue')
  assert.equal(compareTransports(original, [slow, { number: 2, quality: 'fail' }]).reason, 'stalled')
  assert.equal(compareTransports(original, [{ number: 1, quality: 'unsafe' }]).reason, 'unsafe')
  assert.equal(compareTransports(original, [slow, { ...pass, number: 2 }]).reason, 'complete')
  const carried = structuredClone(original)
  for (const family of ['source', 'bound']) carried.history[family].p2.used = 2
  assert.equal(compareTransports(carried, [{ ...slow, number: 3 }]).reason, 'limit')
  assert.equal(compareTransports(carried, [{ ...pass, number: 3 }]).reason, 'complete')
})
