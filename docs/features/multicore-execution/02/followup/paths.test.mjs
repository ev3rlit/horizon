import test from 'node:test'
import assert from 'node:assert/strict'
import { phase, saving, split, scenarios, finishDiagnostics } from './paths.mjs'
import { readCondition } from '../../04/verify.mjs'

// A very short handler on the last slot. Delay only one direction at a time.
const packets = (before, after, drift = 0) =>
  [0, 1, 2, 3].map((slot) => {
    const issued = 100 + slot,
      sent = issued + 2
    const start = sent + 20 + (slot === 3 ? before : 0),
      end = start + 8
    const received = end + 30 + (slot === 3 ? after : 0)
    const offset = drift * (slot - 2)
    return [
      0,
      slot,
      1,
      1,
      slot + 1,
      'finish',
      0,
      50,
      69,
      0,
      issued,
      sent,
      start + offset,
      end + offset,
      received,
      received + 4,
      4,
    ]
  })

test('one phase spans the first issue through the last host completion', () => {
  const g = phase(packets(10, 20), 'finish')
  assert.equal(g.span, 97)
  assert.equal(g.last.outside, 82)
  assert.equal(g.last.handler, 8)
  assert.equal(g.last.port, 4)
  assert.equal(saving(g, 'handler', 0), 0)
  assert.equal(saving(g, 'handler', 1), 8)
})
test('a different worker can become last after shortening the round trip', () => {
  const data = packets(40, 0)
  data[2][13] += 30
  data[2][14] += 30
  data[2][15] += 30
  const g = phase(data, 'finish')
  assert.equal(g.last.slot, 3)
  assert.equal(saving(g, 'outside', 1), g.span - (2 + 38 + 4))
  assert(saving(g, 'outside', 1) < g.last.outside)
})
test('directional lower bounds cancel a constant clock offset per worker', () => {
  const diagnostic = (offset) =>
    finishDiagnostics(
      [
        [0, 0],
        [15000, 0],
        [0, 15000],
        [7500, 7500],
      ].map(([a, b]) => phase(packets(a, b, offset), 'finish')),
    )
  const result = diagnostic(0)
  assert.deepEqual(diagnostic(500000), result)
  assert.deepEqual(
    [result.over_10ms, result.all_under_100us, result.before, result.after, result.unclear],
    [3, 3, 1, 1, 1],
  )
  assert.equal(result.max_uncertain_us, 52)
})
test('duplicate slots, a changed generation, and impossible durations fail closed', () => {
  for (const [index, value] of [
    [1, 3],
    [6, 1],
    [13, 10000],
    [14, 0],
  ]) {
    const data = packets(0, 0)
    data[0][index] = value
    assert.throws(() => phase(data, 'finish'))
  }
  const changed = packets(0, 0)
  changed[0][2]++
  assert.throws(() => finishDiagnostics([phase(packets(0, 0), 'finish'), phase(changed, 'finish')]))
})
const doc = readCondition('B3', 'node', 'worldProfile-100-4').report
test('preserve both full checkpoint rounds and exactly 98 ordinary rounds in each pair', () => {
  for (const pair of doc.pairs) {
    const { cost, b, groups, slots } = split(pair)
    assert.equal(groups.length, 196)
    assert.equal(
      slots.reduce((a, b) => a + b),
      98,
    )
    assert.equal(cost.checkpoint, pair.B.elapsed[20] + pair.B.elapsed[84])
    assert(Math.abs(Object.values(cost).reduce((x, y) => x + y) - b) < 0.001)
  }
})
test('do not silently turn a missing checkpoint or overlapping phases into ordinary work', () => {
  for (const [round, packet, index, value] of [
    [20, 0, 5, 'run'],
    [0, 4, 10, 0],
  ]) {
    const pair = structuredClone(doc.pairs[0])
    pair.B.timing[round].packets[packet][index] = value
    assert.throws(() => split(pair))
  }
})
test('all five ratios contribute, and even zero-cost finish cannot reach the goal', () => {
  const rows = scenarios(doc.pairs.map(split))
  const at = (name) => rows.find((r) => r.intervention === name)
  assert.equal(at('observed').ratio_zero_cost.toFixed(4), '1.2690')
  assert.equal(at('checkpoint_rounds').ratio_zero_cost.toFixed(4), '1.3832')
  assert.equal(at('finish_span').ratio_zero_cost.toFixed(4), '1.4224')
  assert.equal(at('finish_outside').first_cut_pct_for_1_5, 'unreachable')
  assert.equal(at('both_outside').first_cut_pct_for_1_5, 44.3)
})
