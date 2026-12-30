import assert from 'node:assert/strict'
import { test } from 'node:test'
import { equal, digest } from './common.mjs'
import { canonical } from './canonical.mjs'
import { verify, readCondition, matrix } from './verify.mjs'
import { q, summarize, series, compareWidth } from './metrics.mjs'
import { conditions } from './conditions.mjs'

test('04 matrix has an independent enumeration, including all fallback inputs', () => {
  for (const h of ['node', 'web']) {
    const want = matrix(h)
    const entries = ['meter', 'world', 'screen', 'execution', 'joint'].flatMap((f) =>
      conditions(f, h).map((cfg) => ({ family: f, cfg })),
    )
    assert.equal(entries.length, want.size)
    assert.equal(new Set(entries.map((x) => x.cfg.id)).size, want.size)
    for (const r of entries) assert.deepEqual(r, want.get(r.cfg.id))
  }
})
test('numeric identity, history order, omission and generation counterexamples', async () => {
  const record = [
    { generation: 1, events: ['open', 'close'] },
    { generation: 2, reading: -0 },
  ]
  equal(record, structuredClone(record))
  assert.throws(() => equal(record, record.slice(0, 1)))
  for (const mutate of [
    (r) => r[0].events.reverse(),
    (r) => r[1].generation--,
    (r) => (r[1].reading = 0),
    (r) => (r[1].reading = NaN),
  ]) {
    const copy = structuredClone(record)
    mutate(copy)
    assert.throws(() => equal(record, copy))
  }
  assert.throws(() => equal(Infinity, Infinity))
  assert.notEqual(await digest(-0), await digest(0))
  assert.equal(await digest(canonical({ a: 2, b: [1] })), await digest(canonical({ b: [1], a: 2 })))
})
test('nearest rank and median of paired ratios, strict wins, total time for throughput', () => {
  const x = Array.from({ length: 100 }, (_, i) => 100 - i)
  assert.equal(q(x, 0.95), 95)
  assert.equal(q(x, 0.99), 99)
  const r = series([[4], [8], [1], [8], [6]], [[3], [8], [0.1], [6], [3]])
  assert.equal(r.p95.median, 0.75)
  assert.notEqual(r.p95.median, r.b / r.a)
  assert.equal(r.wins, 4)
  assert.equal(r.faster, 4)
  assert.equal(series([[1, 2, 3]], [[1, 1, 1]]).speed.median, 2)
})
test('bad order, missing sample, false batch claim or output change invalidates receipt', () => {
  const id = 'batch-8192-0-8'
  const original = readCondition('A', 'node', id).report
  for (const change of [
    (r) => (r.pairs[1].order = 'AB'),
    (r) => r.pairs[3].B.elapsed.pop(),
    (r) => r.pairs[4].B.selection.rows--,
    (r) => (r.pairs[1].A.hash = '0'.repeat(64)),
    (r) => (r.meta.pilot = true),
    (r) => (r.pairs[1].remaining = 1),
    (r) => (r.pairs[2].stopped.power = 'other'),
  ]) {
    const copy = structuredClone(original)
    change(copy)
    assert.throws(() => verify(copy, 'A', 'node', id))
  }
})
test('invalid packet sequence, stale slot, wrong coverage, missing trace or unreleased resources', () => {
  const id = 'sessions-32-4'
  const r = readCondition('A', 'node', id).report
  const packet = (pair, i = 0) => pair.B.timing[i].packets[0]
  for (const change of [
    (p) => (packet(p, 1)[4] = packet(p)[4]),
    (p) => packet(p)[2]++,
    (p) => packet(p)[6]--,
    (p) => (packet(p)[7] = 9 * 1024 * 1024),
    (p) => (p.B.stopped.bytes = 1),
    (p) => (p.B.stopped.high = 257 * 1024 * 1024),
    (p) => p.B.summaries[4][0][0]++,
    (p) => (p.B.proof.verified.B = 0),
  ]) {
    const copy = structuredClone(r)
    change(copy.pairs[0])
    assert.throws(() => verify(copy, 'A', 'node', id))
  }
  for (const packets of r.audit) for (const p of packets) p[13] = p[12]
  assert.throws(() => verify(r, 'A', 'node', id), /overlap/)
})
test('resolution and same-build one-worker controls cannot be replaced by averages or earlier results', () => {
  const small = readCondition('A', 'web', 'batch-32-0-1').report
  for (const p of small.pairs) p.B.elapsed.fill(small.meta.context.resolutionUs)
  assert.equal(summarize(small).status, 'unresolved')
  const r = {
    platform: 'web',
    stage: 'B1',
    cfg: { kind: 'prepare', n: 64, workers: 2 },
    ratio: { b: 100 },
    thresholds: [],
    status: 'pass',
  }
  compareWidth(r, [{ platform: 'web', stage: 'A', id: 'prepare-64-1', ratio: { b: 101 } }])
  assert.equal(r.status, 'incomplete')
  const matched = { ...r, thresholds: [], status: 'pass' }
  compareWidth(matched, [{ platform: 'web', stage: 'B1', id: 'prepare-64-1', ratio: { b: 100 } }])
  assert.deepEqual(matched.thresholds, ['width'])
  assert.equal(matched.status, 'miss')
})

test('a missing periodic checkpoint, a stale village or a false selection invalidate the run', () => {
  const id = 'worldProfile-100-4'
  const r = readCondition('A', 'node', id).report
  for (const change of [
    (p) => p.B.timing[20].packets.shift(),
    (p) => p.B.placement.owners[12].world.generation--,
    (p) => (p.B.placement.reason = 'requested'),
    (p) => p.B.commits[62]--,
    (p) => p.A.ticks.pop(),
    (p) => p.B.stopped.launched++,
  ]) {
    const copy = structuredClone(r)
    change(copy.pairs[1])
    assert.throws(() => verify(copy, 'A', 'node', id))
  }
})
test('a faster but invalid tail or fewer than four wins is not accepted', () => {
  const small = readCondition('A', 'node', 'batch-8192-0-8').report
  for (const p of small.pairs) {
    p.A.elapsed.fill(100)
    p.B.elapsed.fill(80)
  }
  assert.equal(summarize(small).status, 'pass')
  for (const p of small.pairs) p.B.elapsed.fill(106, 490)
  assert.deepEqual(summarize(small).thresholds, ['p99'])
  for (const [i, p] of small.pairs.entries()) p.B.elapsed.fill(i < 3 ? 80 : 100)
  assert.deepEqual(summarize(small).thresholds, ['wins'])
})

test('screen evidence includes both views, each matching the current committed tick', () => {
  const id = 'screen-100-4'
  const doc = readCondition('A', 'web', id).report
  const side = doc.pairs[1].B
  const { screen } = summarize(doc)
  for (const v of ['grid', 'pair']) {
    assert.equal(side.modes.filter((k) => k === v).length, 50)
    assert(screen[v].submit.b >= screen[v].round.b)
  }
  side.modes[10] = 'grid'
  assert.throws(() => verify(doc, 'A', 'web', id))
  side.modes[10] = 'pair'
  side.submitted[2] = side.elapsed[2] - 1
  assert.throws(() => verify(doc, 'A', 'web', id))
})
test('shared root keeps disjoint slots and counts both completions', () => {
  const id = 'joint-16-4'
  const doc = readCondition('A', 'node', id).report
  const side = doc.pairs[0].B
  const p = side.timing[0].packets.find((x) => x[0] === 1)
  const original = p[1]
  p[1] = 0
  assert.throws(() => verify(doc, 'A', 'node', id))
  p[1] = original
  side.execution[3] = side.elapsed[3] + 1
  assert.throws(() => verify(doc, 'A', 'node', id))
})
