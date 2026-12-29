// The prior 24-square check is an auxiliary regression guard. It carries
// no structural or acceptance credit and does not change the grade.
import assert from 'node:assert/strict'
import { retrieve, referenceVectors } from '../improvement/rank.mjs'
import { previous, original } from './prior.mjs'

const { all, families } = referenceVectors()
const prior = previous('../development-observations')
const first = previous('before/development-observations')
export function distinguish(id, observed) {
  const group = families.get(original.get(id).family)
  return { all: retrieve(id, observed, all), family: retrieve(id, observed, group) }
}

export function retained(old, next) {
  return ['all', 'family'].every((key) => {
    const a = old[key],
      b = next[key]
    if (a.status === 'external') return b.status === 'external'
    if (b.status === 'own') return true
    return a.status === 'other' && b.status === 'other' && b.closer <= a.closer && b.margin >= a.margin
  })
}
export function earlier(id) {
  return prior.get(id).observed
}

export function screenColor(id, pick, sample) {
  const old = distinguish(id, earlier(id))
  const skipped = new Set()
  const attempts = []
  while (true) {
    const row = pick(skipped)
    const { key, serial } = row
    assert.ok(!skipped.has(serial), id)
    const record = sample(row, attempts.length)
    assert.deepEqual([record.id, record.key, record.serial], [id, key, serial])
    attempts.push(record)
    if (row.stage === 'p4' && row.recipe === 'neutral')
      assert.deepEqual(record.observed, earlier(id), id)
    if (retained(old, distinguish(id, record.observed))) return { row, attempts }
    skipped.add(serial)
  }
}

export function verifyColor({ swatches, high, tests, chosen, events }) {
  const trace = new Set(
    events.filter((e) => e.stage === 'swatch' && e.status === 'checked').map((e) => e.serial),
  )
  const details = []
  assert.equal(swatches.length, 878)
  for (const [i, packet] of swatches.entries()) {
    const { id, before, after } = packet
    const observation = high[i]
    assert.deepEqual(
      [id, before.key, after.key],
      [observation.id, observation.samples[0].key, observation.samples[1].key],
      id,
    )
    assert.deepEqual(before.observed, earlier(id), id)
    if (chosen.has(id)) {
      const history = tests.get(id).swatches
      const last = history.at(-1)
      for (const { serial } of history) assert.ok(trace.has(serial), id)
      assert.equal(last.serial, chosen.get(id).serial)
      assert.deepEqual(last.observed, after.observed, id)
      assert.deepEqual(last.planes, after.planes, id)
    } else assert.deepEqual(before, after, id)
    const previous = distinguish(id, before.observed)
    const next = distinguish(id, after.observed)
    assert.ok(retained(previous, next), id)
    details.push({ id, missed: first.get(id).margin < 0, previous, next })
  }
  const count = (rows, side, key) =>
    Object.fromEntries(
      ['own', 'other', 'ambiguous', 'missing', 'external'].map((name) => [
        name,
        rows.filter((r) => r[side][key].status === name).length,
      ]),
    )
  const missed = details.filter((r) => r.missed)
  assert.equal(missed.length, 61)
  assert.equal(count(details, 'previous', 'all').own, 877)
  const summarize = (key) => ['previous', 'next'].map((side) => count(details, side, key))
  return {
    all: summarize('all'),
    families: summarize('family'),
    originallyMissed: count(missed, 'next', 'all'),
    reranked: [...tests.values()].filter((r) => r.swatches.length > 1).length,
    rejected: [...tests.values()].reduce((n, r) => n + r.swatches.length - 1, 0),
    other: details.filter((r) => r.next.all.status !== 'own'),
  }
}
