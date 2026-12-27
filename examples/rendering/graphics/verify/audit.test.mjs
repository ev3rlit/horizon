import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { checkInventory, gate, inventory } from './audit.mjs'
import { controls, elapsed, quantiles, submit, trial } from './clock.mjs'
import { lightHistory, sessions } from './records.mjs'
import { qualify } from './probes.mjs'
import { inspectDepth } from './surface.mjs'

const open = (file) =>
  JSON.parse(gunzipSync(readFileSync('docs/features/graphics/v1/measurements/' + file + '.json.gz')))

test('integer union handles nested intervals, ties, gaps and unordered passes', () => {
  assert.equal(
    elapsed([
      [25, 27],
      [12, 15],
      [0, 9],
      [0, 0],
      [8, 12],
      [5, 7],
      [0, 4],
    ]),
    17e-6,
  )
  assert.throws(() => elapsed([]))
  assert.throws(() => elapsed([[4, 3]]))
  assert.throws(() => elapsed([[0, 0]]))
  assert.throws(() => elapsed([[0, 1.5]]))
  assert.equal(quantiles(Array.from({ length: 240 }, (_, i) => 240 - i)).p95, 228)
  assert.throws(() => quantiles([1, null, 2]))
})

test('neither backend nor either control order can silently disappear', () => {
  const all = inventory()
  assert.equal(all.length, 43)
  checkInventory(all)
  for (const part of ['webgl2', 'webgpu', 'controls', '1080-taa-surface']) {
    assert.throws(() => checkInventory(all.filter((file) => !file.includes(part))))
  }
  assert.throws(() => checkInventory([...all, all[0]]))
  const pair = [{ pass: true }, { pass: true }]
  assert.equal(gate(10, 9, true, pair).pass, true)
  for (const costs of [
    [10, 9.000001],
    [null, 1],
    [10, null],
    [10, NaN],
    [0, 0],
  ]) {
    assert.equal(gate(...costs, true, pair).pass, false)
  }
  assert.equal(gate(10, 8, false, pair).pass, false)
  assert.equal(gate(10, 8, true, [pair[0]]).pass, false)
  assert.equal(gate(10, 8, true, [pair[0], { pass: false }]).pass, false)
})

test('the original session, tick, display count and device interval must match', () => {
  const item = open('webgpu-720-native-baseline')
  const run = item.runs[0],
    data = run.data,
    check = sessions()
  check(run, item, 'cost1')
  assert.throws(() => check(run, item, 'cost1'), /repeated/)
  const row = data.measures[105]
  const change = (fields) => submit({ ...row, timing: { ...row.timing, ...fields } }, item.labels, false)
  assert.throws(() => change({ submissions: [105] }), /identity/)
  assert.throws(() => change({ missing: 'range', gpu: null }))
  assert.throws(
    () => change({ passes: [...row.timing.passes, [item.labels.indexOf('toneMapping')]] }),
    /toneMapping/,
  )
  assert.throws(() => change({ passes: row.timing.passes.slice(1) }), /union/)
  for (const pass of ['road.hit', 'present', 'geometry.draw']) {
    const passes = row.timing.passes.map((p) => (item.labels[p[0]] === pass ? [p[0]] : p))
    assert.throws(() => change({ passes }), /empty pass/)
  }
  assert.throws(() => trial({ ...data, measures: data.measures.slice(1) }, item.labels, false))
  data.measures[150].weather = 1
  assert.throws(() => lightHistory(data))
})

test('out-of-range queries, swapped legs and invented timings cannot qualify', () => {
  const item = open('webgl2-720-native-baseline')
  const row = item.runs[0].data.measures[61]
  assert.equal(submit(row, [], false), null)
  assert.throws(() => submit({ ...row, timing: { ...row.timing, gpu: row.idleMs } }, [], false))
  const orders = open('webgl2-720-native-weather.controls')
  assert(controls(orders, false).every((o) => !o.pass))
  assert.throws(() => controls(orders, true))
  orders.visits.reverse()
  assert.throws(() => controls(orders, false))
})

test('a below-threshold depth difference can still miss the millimetre contact bound', () => {
  const points = [[12, 'bed', 0.01, 0.4]]
  assert.equal(inspectDepth([0.01], points).contacts, 1)
  assert.throws(() => inspectDepth([], points), /missing/)
  assert.throws(() => inspectDepth([0.010009], points), /1 mm/)
  assert.throws(() => inspectDepth([0.01002], points), /depth mismatch/)
})

test('a probe cannot change its reference together with its measured value', () => {
  const probes = open('probes')
  const record = probes.checks[0].results.find((t) => t.tag === 'cells').values
  record.edge.actual[4][0] = record.edge.expected[4][0] = 42
  assert.throws(() => qualify(probes, probes.input), /cell edge/)
})

test('an accepted 1080p TAA comparison still has locally worse disocclusions', () => {
  const { frames } = open('masks/1080')
  const [reference, before, after] = ['native-baseline', 'taa-baseline', 'taa-boundedTaa'].map(
    (name) => open('webgpu-1080-' + name).capture.data.pixels,
  )
  const changes = frames.flatMap(({ seq, reveals }, i) =>
    reveals.map(([pixel, previous, age], j) => {
      const [r, a, b] = [reference, before, after].map((rows) => rows[i].values.reveals[j])
      const original = Math.abs(a - r)
      const candidate = Math.abs(b - r)
      return { seq, pixel, previous, age, original, candidate, delta: candidate - original }
    }),
  )
  const tally = [-1, 0, 1].map((sign) => changes.filter((s) => Math.sign(s.delta) === sign).length)
  assert.deepEqual(tally, [2723, 9944, 2063])
  changes.sort((a, b) => a.delta - b.delta)
  const locate = (s) => [
    s.seq,
    s.pixel % 1920,
    Math.floor(s.pixel / 1920),
    s.previous,
    s.age,
    +s.original.toFixed(4),
    +s.candidate.toFixed(4),
  ]
  assert.deepEqual(locate(changes[0]), [124, 1000, 624, 'sphere0', 0, 1755.7668, 7.7112])
  assert.deepEqual(locate(changes.at(-1)), [195, 1065, 624, 'post10', 0, 378.1732, 608.9996])
})
