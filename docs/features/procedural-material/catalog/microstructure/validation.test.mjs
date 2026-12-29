import assert from 'node:assert/strict'
import { test } from 'node:test'
import { earlier, distinguish, screenColor, retained } from './swatch.mjs'
import { inspectPattern, patternCard } from './geometry.mjs'
import { index, summary, keyOf, original, previous } from './prior.mjs'
import { auditVariations, identityStudy } from './variations.mjs'

test('veto a new nearest neighbour on either the full catalog or family and replay the next paid sample', () => {
  const id = 'brick_wall_11'
  const known = earlier(id),
    foreign = earlier('bark_willow_02')
  const own = distinguish(id, known)
  assert.equal(own.all.status, 'own')
  const wrong = distinguish(id, foreign)
  assert.equal(retained(own, wrong), false)
  assert.equal(retained(own, { ...own, family: wrong.all }), false)
  assert.equal(retained(own, { ...own, all: wrong.all }), false)
  assert.equal(retained(wrong, own), true)
  const first = { serial: 1, key: 'trial', stage: 'p5', recipe: 'paired' }
  const second = { serial: 2, key: 'same', stage: 'p4', recipe: 'neutral' }
  const pick = (skipped) => (skipped.has(first.serial) ? second : first)
  const probe = ({ serial, key }) => ({ id, key, serial, observed: serial === 1 ? foreign : known })
  const checked = screenColor(id, pick, probe)
  assert.equal(checked.row, second)
  assert.deepEqual(checked.attempts, [probe(first), probe(second)])
  assert.throws(() => screenColor(id, pick, () => probe(second)))
  assert.throws(() =>
    screenColor(
      id,
      () => second,
      (s) => ({ ...probe(s), observed: foreign }),
    ),
  )
  assert.throws(() => screenColor(id, () => first, probe))
})

test('periods must be detectable on the correct axis and orientations wrap modulo a half turn', () => {
  const id = 'brick_wall_11'
  const row = { cycles: 12, fundamental: 0.26, score: 0.32, contrast: 12 }
  const cross = { ...row, cycles: 6, coherence: 0.98, stagger: 0.5 }
  const source = {
    y: row,
    x: cross,
    axis: 'y',
    cross,
    coherence: 0.5,
    angle: Math.PI * 0.49,
    widthM: 0.31,
    heightM: 0.15,
    width: 0.045,
    shade: 0.19,
    depthM: 0.001,
  }
  const same = { ...source, angle: -Math.PI * 0.49 }
  const seen = inspectPattern(source, same)
  assert.ok(seen.rows && seen.columns && seen.aligned)
  assert.ok(Math.abs(seen.degrees - 3.6) < 1e-8)
  const rotated = { ...same, axis: 'x', heightM: 0.31, angle: 0 }
  const off = inspectPattern(source, rotated)
  assert.ok(!off.rows && !off.onAxis && !off.columns && !off.aligned)
  assert.equal(off.intervalError, null)
  const weak = { ...same, y: { ...row, contrast: 1 }, coherence: 0.02 }
  const noise = inspectPattern(source, weak)
  assert.ok(!noise.rows && !noise.onAxis && !noise.aligned)
  assert.equal(noise.degrees, null)
  const info = {
    id,
    layout: { ...source, roles: ['joint', 'patch'] },
    input: { mean: [0.2, 0.18, 0.18] },
  }
  const card = patternCard({ id, source, samples: [{ value: weak }, { value: same }] }, info)
  assert.deepEqual(card.counts, [false, true])
  assert.equal(card.courses[1], null)
  assert.equal(card.courses[2].pitchM, 0.15)
  assert.equal(patternCard({ id }, { id }), undefined)
})

test('replaying the previous release against itself creates no peer gains or new seed passes', () => {
  const low = index(
    [...summary.values()].map((v) => ({ ...structuredClone(v), raw128: 'test', score: keyOf(v) })),
  )
  const identity = identityStudy(low)
  assert.equal(identity.paired.length, 166)
  assert.deepEqual(identity.after, identity.before)
  for (const key of ['first', 'nearest', 'peer']) {
    assert.equal(identity[key].gained, 0)
    assert.equal(identity[key].lost, 0)
    assert.deepEqual(identity[key].after, identity[key].before)
  }
  const random = [...previous('seeds').values()]
  const old = { random, high: [...original.values()], chosen: new Set() }
  const seeds = auditVariations(old)
  assert.equal(seeds.n, 4390)
  assert.deepEqual(seeds.current, seeds.previous)
  assert.deepEqual([seeds.gained, seeds.lost, seeds.unchangedDifferences], [[], [], []])
  random[0].samples[0].seed = 7
  assert.throws(() => auditVariations(old))
  low.values().next().value.generated.angleDeg[0] += 1
  assert.throws(() => identityStudy(low))
})
