import assert from 'node:assert/strict'
import { test } from 'node:test'
import { original, spectra, summary, index } from './prior.mjs'
import { review, breakdown, stats, scorecard, intersection, unmet } from './review.mjs'
import { frameNames } from './archive.mjs'
import { baseline, changes, choose, judge } from './decision.mjs'

test('the same recorded plate against itself yields no promotions, including absent and partial observations', () => {
  const ids = [
    ...new Set([
      ...['pass', 'fail', 'incomplete'].map(
        (wanted) => [...original].find(([, r]) => r.samples[1].status === wanted)[0],
      ),
      ...['negativeZ', 'missingMask'].map((k) => [...original].find(([, r]) => r.source[k])[0]),
    ]),
  ]
  const same = (row) => ({
    ...row,
    samples: row.samples.map((r, i) => (i % 2 ? r : { ...row.samples[i + 1], side: 'before' })),
  })
  const gpu = ids.map((id) => same(original.get(id)))
  const bands = ids.map((id) => same(spectra.get(id)))
  const list = index(ids.map((id) => ({ id, roles: ['grain', 'strand'] })))
  const result = review(gpu, summary, bands, list, new Map())
  const info = breakdown(result)
  assert.equal(info.changed, 0)
  assert.ok(info.webgpu.old.incomplete > 0)
  assert.deepEqual(info.webgpu.old, info.webgpu.current)
  assert.deepEqual(info.coarse.gained, {})
  assert.deepEqual(info.webgl2.lost, [])
  assert.equal(info.luma.distributionTV.down, 0)
  assert.equal(info.normal.distributionTV.up, 0)
  assert.ok(info.normal.n < info.n)
  assert.deepEqual(stats([undefined, null]), { n: 0, median: null })
  assert.equal(stats([2, 6, 3, 5, null]).median, 3)
  assert.equal(scorecard(result).trim().split('\n').length, ids.length + 1)
  const [a, b, c] = frameNames(gpu[0])
  assert.notEqual(a, b)
  assert.equal(b, c)
  bands[0].samples[0].raw = '0'.repeat(64)
  assert.throws(() => review(gpu, summary, bands, list, new Map()))
})

test('unrounded rejection cannot turn into a pass by presentation rounding', () => {
  const grade = { scores: [91, 80, 92, 86, 87, 92, 95], emss: 90, status: 'fail', reasons: [] }
  const next = { ...grade, reasons: ['frequency.below80', 'emss.below90'] }
  assert.deepEqual(changes(grade, next).lost, ['frequency', 'emss'])
  assert.deepEqual(changes(next, grade).gained, ['frequency', 'emss'])
})

test('an isolated gain cannot pay for the other channel, a changed finish or a different reference', () => {
  const base = baseline('brick_crosswalk', { original, spectra, summary })
  const old = { ...base, stage: 'p4', recipe: 'neutral', serial: 1, steps: 3 }
  const next = {
    ...old,
    raw: 'another',
    recipe: 'paired',
    serial: 2,
    large: { ...base.large, tv: base.large.tv.map((e) => e * 0.85) },
  }
  assert.equal(choose(base, [old, next]), next)
  assert.equal(choose(base, [old, { ...next, unstable: true }]), old)
  assert.equal(choose(base, [old, { ...next, cross: true }]), old)
  const trade = {
    ...next,
    large: { ...next.large, tv: [0, base.large.tv[1] + 0.02] },
  }
  assert.ok(judge(base, trade).reasons.includes('lower.normal'))
  assert.equal(choose(base, [old, trade]), old)
  assert.throws(() => choose(base, [next]))
  assert.throws(() => choose(base, [{ ...old, raw: 'wrong' }, next]))
})

test('a simultaneous pass needs the same specimen on both backends and at both distances', () => {
  const yes = { status: 'pass', emss: 92 }
  const no = { status: 'fail', emss: 88 }
  const missing = { status: 'incomplete', emss: null }
  const stats = intersection([
    { id: 'all', native: [no, yes], webgl: [no, yes], cpu: [no, yes] },
    { id: 'gap', native: [no, yes], webgl: [yes, no], cpu: [no, yes] },
    { id: 'far', native: [yes, yes], webgl: [yes, yes], cpu: [yes, no] },
    { id: 'unknown', native: [missing, missing], webgl: [missing, missing], cpu: [no, yes] },
  ])
  assert.deepEqual([stats.before, stats.after, stats.gained, stats.lost], [1, 1, 1, ['far']])
  assert.deepEqual([stats.n, stats.paired, stats.improvedBoth, stats.lower128], [4, 3, 2, 1])
  assert.equal(stats.worst128[0].coarse, -4)
})

test('remaining blockers keep missing specimens separate and count a shared miss once per ID', () => {
  const result = unmet([
    { status: 'fail', reasons: ['frequency.below80', 'emss.below90'] },
    { status: 'fail', reasons: ['frequency.below80', 'frequency.below80'] },
    { status: 'fail', reasons: ['structure.below80'] },
    { status: 'incomplete', reasons: ['relief.missing'] },
    { status: 'pass', reasons: [] },
  ])
  assert.deepEqual(result, {
    failed: 3,
    any: { 'frequency.below80': 2, 'emss.below90': 1, 'structure.below80': 1 },
    alone: { 'frequency.below80': 1, 'structure.below80': 1 },
    multiple: 1,
    aboveTotal: 2,
    missing: 1,
  })
  assert.throws(() => unmet([{ status: 'fail', reasons: [] }]))
})
