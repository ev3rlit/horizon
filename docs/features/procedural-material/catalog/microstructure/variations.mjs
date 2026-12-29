// Feature and seed diagnostics use the same comparators and development
// split as the previous edition. They cannot feed back into selection.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { feature, identity } from '../improvement/identity.mjs'
import { read, lines } from '../improvement/reference.mjs'
import { ids, index, summary, original, keyOf } from './prior.mjs'
import { stats } from './review.mjs'
import { tally } from './screen.mjs'

const both = (m, key = 'margin') =>
  !m || m.left[key] == null || m.right[key] == null
    ? 'incomplete'
    : m.left[key] > 0 && m.right[key] > 0
      ? 'closer'
      : 'ambiguous'
export function seeds(root) {
  return ids.map((id) => {
    const record = read(join(root, 'seeds', id + '.json'))
    const { shape, metric, cal } = summary.get(id)
    return {
      id,
      key: record.key,
      source: keyOf(record),
      samples: record.samples.map(({ morph, ...s }) => {
        assert.equal(morph.threshold, shape.threshold, id)
        return { ...s, primary: feature(metric, shape, morph, cal) }
      }),
    }
  })
}
function variationSummary(records) {
  const runs = records.flatMap((r) => r.samples)
  return {
    materials: records.length,
    allPass: records.filter((r) => r.samples.every((s) => s.status === 'pass')).length,
    anyPass: records.filter((r) => r.samples.some((s) => s.status === 'pass')).length,
    status: tally(runs.map((r) => r.status)),
    frequency: stats(runs.map((r) => r.scores[1])),
    emss: stats(runs.map((r) => r.emss)),
    primary: tally(runs.map((r) => r.primary.result)),
  }
}
export function auditVariations({ random, high, chosen }) {
  const old = index(lines('seeds.jsonl'))
  assert.equal(old.size, 878)
  assert.deepEqual(
    random.map((v) => v.id),
    ids,
  )
  const changed = [],
    gained = [],
    lost = []
  const previous = []
  for (const [i, current] of random.entries()) {
    const { id, key, samples } = current
    const prev = old.get(id)
    previous.push(prev)
    assert.equal(original.get(id).samples[1].key, prev.key, id)
    assert.equal(high[i].samples[1].key, key, id)
    for (const a of [prev, current])
      assert.deepEqual(
        a.samples.map((s) => s.seed),
        [23, 37, 43, 59, 71],
      )
    const former = prev.samples.every((r) => r.status === 'pass')
    const now = samples.every((r) => r.status === 'pass')
    if (former && !now) lost.push(id)
    if (!former && now) gained.push(id)
    if (!chosen.has(id) && keyOf(prev.samples) !== keyOf(samples)) changed.push(id)
  }
  return {
    n: random.length * 5,
    gained,
    lost,
    previous: variationSummary(previous),
    current: variationSummary(random),
    unchangedDifferences: changed,
  }
}
function comparePairs(pairs) {
  const statuses = pairs.map(([a, b]) => [both(a), both(b)])
  return {
    n: pairs.length,
    before: tally(statuses.map((r) => r[0])),
    after: tally(statuses.map((r) => r[1])),
    gained: statuses.filter(([a, b]) => a !== 'closer' && b === 'closer').length,
    lost: statuses.filter(([a, b]) => a === 'closer' && b !== 'closer').length,
  }
}
export function identityStudy(low) {
  const rows = index(
    ids.map((id) => {
      const old = summary.get(id)
      const { raw128, score, ...v } = low.get(id)
      assert.equal(keyOf(v), score, id)
      assert.deepEqual([v.basis, v.shape, v.reference], [old.basis, old.shape, old.reference], id)
      const primary = feature(old.metric, v.shape, v.morph, old.cal, v.lobe, [
        v.reference.coverage,
        v.generated.coverage,
      ])
      return { ...old, ...v, primary }
    }),
  )
  const compare = (id, other) =>
    other && rows.has(other) ? identity(rows.get(id), rows.get(other)) : null
  const primary = [...rows.values()].map((r) => r.primary.result)
  const peer = lines('peer.jsonl')
  assert.equal(peer.length, 166)
  assert.equal(new Set(peer.flatMap(({ a, b }) => [a, b])).size, 80)
  const pairs = peer.map(({ a, b, comparison }) => {
    assert.deepEqual(identity(summary.get(a), summary.get(b)), comparison)
    return [comparison, compare(a, b)]
  })
  const axis = (name) =>
    ids.map((id) => {
      const old = summary.get(id)
      const other = name === 'first' ? old.opponent : old.nearestShape
      return [old.comparison[name], compare(id, other)]
    })
  return {
    before: tally(ids.map((id) => summary.get(id).primary.result)),
    after: tally(primary),
    first: comparePairs(axis('first')),
    nearest: comparePairs(axis('nearest')),
    peer: comparePairs(pairs),
    paired: peer.map(({ a, b }, i) => [a, b, ...pairs[i].map((row) => both(row))]),
  }
}
