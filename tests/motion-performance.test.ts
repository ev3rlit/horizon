import assert from 'node:assert/strict'
import test from 'node:test'
import { links, ranking, spiders } from '../examples/motion/performance-inputs.ts'
import { cpuDecision, cpuSummary, gpuDecision, quantile } from '../examples/motion/performance.ts'
import { motionDatabase, motionSearch } from '@everlight/motion-search'
import { dynamics } from '@everlight/dynamics'
import { projectDistance } from 'everlight-engine/solver'

test('04 | cropped fixed inputs reproduce all ranks, contact changes, multipliers and restored poses', () => {
  for (const start of [() => spiders(1), () => ranking(13, 5), () => links(20, 3)]) {
    const live = start(),
      restored = start()
    for (let t = 0; t < 123; t++) {
      if (t === 29 || t === 60 || t === 88) restored.restore()
      live.tick(t)
      restored.tick(t)
      assert.deepEqual(live.audit(t), restored.audit(t))
    }
  }
})

test('04 | frozen feature indexes, copied data and tree selection agree under filters and switching costs', () => {
  const stats = { revision: 'walk', mean: [1, 2, -1], scale: [2, 0.125, 2], weights: [1, 4, 0] }
  const rows = Array.from({ length: 120 }, (_, i) => ({
    id: 'key' + (120 - i),
    vector: [i % 7, i % 4, i * 3],
    contacts: i % 3 ? ['left', 'right'] : ['left'],
    tags: i % 5 ? [] : ['blocked'],
  }))
  const linear = motionDatabase.index(stats, rows)
  const tree = motionDatabase.index(stats, rows, 'kd-tree')
  const copy = structuredClone(linear)
  rows[1].vector.fill(NaN)
  stats.mean.fill(0)
  for (let i = 0; i < 20; i++) {
    const query = {
      revision: 'walk',
      vector: [i, 2 * i, 20],
      required: ['left', 'right'],
      forbiddenTags: ['blocked'],
      current: 'key29',
      switchCost: 17,
    }
    const hits = motionSearch.rank(linear, query)
    assert.deepEqual(hits, motionSearch.query(copy, query))
    assert.deepEqual(hits, motionSearch.search(tree, query, 120).hits)
    assert.deepEqual(hits.slice(0, 8), motionSearch.nearest(tree, query, 8))
    assert.equal(hits.length, 64)
  }
})

test('04 | no trust inheritance across copies, mutable requests or arithmetic overflow', () => {
  const index = motionDatabase.index({ revision: '1', mean: [0], scale: [1], weights: [1] }, [
    { id: 'a', vector: [0], contacts: [] },
  ])
  const query = { revision: '1', vector: [0], required: [] }
  for (const features of [[], [NaN], [1, 2]]) {
    const broken = { ...index, data: [{ ...index.data[0], features }] }
    assert.throws(() => motionSearch.rank(broken, query), /search.dimension/)
    assert.throws(() => motionSearch.search(broken, query, 1), /search.dimension/)
  }
  assert.throws(() => motionSearch.rank(index, { ...query, vector: [Number.MAX_VALUE] }), /search.cost/)
  assert.throws(
    () => motionSearch.rank(index, { ...query, required: new Array<string>(1) }),
    /search.keys/,
  )
  assert.throws(() => motionSearch.rank(index, { ...query, switchCost: Infinity }), /search.switch/)
  assert.throws(() => motionSearch.distance([1], [Infinity]), /search.dimension/)
})

test('04 | compliant updates retain arbitrary fields, preserve fixed anchors and reject invalid scalars', () => {
  const a = { position: [-1, 2, -3], inverseMass: 0, tag: 'a' } as const
  const b = { position: [1, 1, -1], inverseMass: 2, tag: 'b' } as const
  const step = projectDistance(a, b, 1, 1 / 3600, 1 / 60)
  assert.equal(step.a, a)
  assert.equal(step.b.tag, 'b')
  assert.equal(step.lambda, -2 / 3)
  assert.deepEqual(step.b.position, [1 - 8 / 9, 1 + 4 / 9, -1 - 8 / 9])
  assert.throws(() => projectDistance(a, b, 1, 1 / 3600, 1 / 60, NaN), /dynamics.constraint/)
  assert.throws(() => projectDistance(a, b, 1, 1 / 3600, 0), /dynamics.time/)
  assert.throws(
    () => projectDistance(a, { ...b, position: [Infinity, 0, 0] }, 1, 0, 1 / 60),
    /dynamics.particle/,
  )
  assert.throws(
    () =>
      dynamics.distance({ ...a, velocity: [NaN, 0, 0] }, { ...b, velocity: [0, 0, 0] }, 1, 0, 1 / 60),
    /dynamics.particle/,
  )
})
test('04 | nearest-rank, paired round sums and both strict/non-strict cutoffs', () => {
  const samples = (n: number) => Array.from({ length: n }, (_, i) => n - i)
  assert.equal(quantile(samples(1200), 1200, 1140), 1140)
  assert.equal(quantile(samples(240), 240, 228), 228)
  assert.throws(() => quantile(samples(239), 240, 228), /missing/)
  assert.throws(() => quantile([1, 2, NaN], 3, 2), /missing/)
  const result = (values: number[]) => cpuSummary([values, values, values])
  const base = cpuSummary([
    [1, 8, 1],
    [8, 1, 1],
    [4, 4, 4],
  ])
  assert.equal(base.medianSum, 10)
  assert.equal(cpuDecision(base, result([3, 3, 3])).pass, true)
  assert.equal(cpuDecision(base, result([3, 3, 3.001])).pass, false)
  assert.equal(cpuDecision(base, result([1, 1, 5])).pass, false)
  const cell = (ms: number, bytes: number) => Array(3).fill({ ms, bytes })
  assert.equal(gpuDecision(cell(2, 3), cell(2, 2)).pass, true)
  assert.equal(gpuDecision(cell(2, 3), cell(1, 3)).pass, false)
  assert.equal(gpuDecision(cell(2, 3), cell(2.001, 1)).pass, false)
})
