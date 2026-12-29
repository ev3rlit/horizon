// An additional development check. The value used during calibration does
// not prove structural identity, even if retrieval is unambiguous.
import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { targets } from '../design.mjs'
import { lines, hash } from './reference.mjs'

const file = (f) => new URL(f, import.meta.url)
const fixed = (x) => +x.toFixed(9)
const valid = (v) =>
  Array.isArray(v) && v.length === 4 && v.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3])
// Only the observed four-vector is rounded here (six fractional digits).
// Rounding moves it at most 1e-6. Each of the two distances is 1-Lipschitz.
const uncertainty = 2e-6
export function retrieve(id, observed, references) {
  if (observed == null) return { status: 'missing' }
  assert.ok(valid(observed), id)
  const own = references.get(id)
  assert.ok(valid(own), id)
  const target = gap(observed, own)
  let margin = Infinity,
    closest = null,
    closer = 0,
    tied = 0
  for (const [other, reference] of references) {
    if (other === id) continue
    assert.ok(valid(reference), other)
    const d = gap(observed, reference) - target
    if (d < -uncertainty) ++closer
    else if (d <= uncertainty) ++tied
    if (d < margin || (d === margin && other < closest)) {
      closest = other
      margin = d
    }
  }
  if (closest === null) return { status: 'external' }
  return {
    status: closer ? 'other' : tied ? 'ambiguous' : 'own',
    closest,
    distance: fixed(target),
    margin: fixed(margin),
    closer,
    tied,
  }
}
const counts = (items, key) =>
  Object.fromEntries(
    ['own', 'other', 'ambiguous', 'external', 'missing'].map((k) => [
      k,
      items.filter((r) => r[key].status === k).length,
    ]),
  )
const describe = (rows) => ({
  count: rows.length,
  ...Object.fromEntries(
    ['beforeGroup', 'afterGroup', 'beforeAll', 'afterAll'].map((k) => [k, counts(rows, k)]),
  ),
  lost: rows
    .filter((r) => r.beforeGroup.status === 'own' && r.afterGroup.status !== 'own')
    .map((r) => r.id),
  recovered: rows.filter((r) => r.beforeGroup.status === 'other' && r.afterGroup.status === 'own')
    .length,
})
const lookup = (path) => {
  const data = lines(path),
    map = new Map(data.map((x) => [x.id, x]))
  assert.equal(map.size, 878)
  assert.equal(map.size, data.length)
  return map
}
export function referenceVectors() {
  const source = lookup('source.jsonl')
  const maps = Map.groupBy(lines('../measurements.jsonl'), (x) => x.id)
  const all = new Map(),
    families = new Map()
  for (const [id, , family] of targets) {
    const records = maps.get(id),
      meta = source.get(id)
    assert.ok(records.every((r) => r.revision === meta.revision))
    const exact = (k) => {
      const found = records.filter((row) => row.key === k)
      assert.equal(found.length, 1, id)
      return found[0]
    }
    const vector = [...exact(meta.colorKey).palette[1], exact('Rough').roughness]
    if (!families.has(family)) families.set(family, new Map())
    families.get(family).set(id, vector)
    all.set(id, vector)
  }
  assert.equal(all.size, 878)
  assert.equal(families.size, 47)
  return { all, families }
}
function execute(verify) {
  const before = lookup('before/development-observations.jsonl'),
    after = lookup('../development-observations.jsonl')
  const { all, families } = referenceVectors()
  const records = targets.map(([id, , family, , , , , , , scope, first]) => {
    const a = before.get(id),
      b = after.get(id)
    const group = families.get(family)
    if (first !== '-') {
      const diff = gap(b.observed, all.get(first)) - gap(b.observed, all.get(id))
      assert.ok(Math.abs(diff - b.margin) <= 3.1e-6, id)
    }
    return {
      id,
      family,
      scope,
      first,
      beforeMargin: a.margin ?? null,
      afterMargin: b.margin ?? null,
      beforeGroup: retrieve(id, a.observed, group),
      afterGroup: retrieve(id, b.observed, group),
      beforeAll: retrieve(id, a.observed, all),
      afterAll: retrieve(id, b.observed, all),
    }
  })
  const previous = records.filter((r) => r.beforeMargin < 0)
  const peer = records.filter((r) => r.scope === 'peer')
  assert.deepEqual([previous.length, peer.length], [61, 80])
  const header = [
    'id',
    'family',
    'first',
    'beforeMargin',
    'afterMargin',
    ...['beforeGroup', 'afterGroup', 'beforeAll', 'afterAll'].flatMap((k) => [
      k,
      k + 'Closest',
      k + 'Margin',
      k + 'Closer',
      k + 'Tied',
    ]),
  ]
  const line = (r) => [
    r.id,
    r.family,
    r.first,
    r.beforeMargin,
    r.afterMargin,
    ...[r.beforeGroup, r.afterGroup, r.beforeAll, r.afterAll].flatMap((q) => [
      q.status,
      q.closest,
      q.margin,
      q.closer,
      q.tied,
    ]),
  ]
  const tsv = [header, ...records.map(line)]
    .map((row) => row.map((v) => v ?? '-').join('\t') + '\n')
    .join('')
  const report = {
    scope:
      'Development only. 24x24 linear mean RGB and roughness. Both editions against all pinned current targets in the same family, then all 878. These four signals are fitted. No structural or independent grade.',
    uncertainty,
    sources: Object.fromEntries(
      [
        'source.jsonl',
        '../measurements.jsonl',
        '../targets-878.tsv',
        'before/development-observations.jsonl',
        '../development-observations.jsonl',
      ].map((f) => [f, hash(readFileSync(file(f)))]),
    ),
    firstOpponentCorrections: previous.filter((r) => r.afterMargin > 0).length,
    all: describe(records),
    previouslyMissed: describe(previous),
    peer: describe(peer),
    errors: records
      .filter((x) => ['ambiguous', 'other'].includes(x.afterGroup.status))
      .map((x) => ({ id: x.id, ...x.afterGroup })),
    results: hash(tsv),
  }
  for (const [name, data] of Object.entries({
    'rank.tsv': tsv,
    'rank.json': JSON.stringify(report, null, 2) + '\n',
  })) {
    if (verify) assert.equal(hash(readFileSync(file(name))), hash(data), name)
    else writeFileSync(file(name), data)
  }
  console.log(report.all, report.errors)
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  execute(process.argv.includes('--verify'))
