// Offline audit. Recompute summary tables from the stored raw events, and independently
// join every frame to its source fixture. The historical failures must remain visible.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './common.mjs'

const read = (path) => JSON.parse(readFileSync(join(root, path + '.json'), 'utf8'))
const series = [
  ['baseline', 'a', 54],
  ['cli-only', 'b1', 30],
  ['structural', 'b2', 12],
  ['final', 'final', 54],
]
const reference = read('design-a')
assert.equal(reference.length, 46)
const content = ({ rebuilt, ...fields }) => fields
for (const tag of ['b2', 'final']) {
  const actual = read('design-' + tag)
  assert.deepEqual(actual.map(content), reference.map(content))
  assert.deepEqual(actual[34].rebuilt, ['bedBars'])
  assert.deepEqual(
    actual.slice(35, 40).map((v) => v.rebuilt.length),
    [5, 3, 4, 3, 3],
  )
}
const rows = readFileSync(join(root, 'frames.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
const frames = new Map(rows.map((r) => [r.tag + '/' + r.name, r]))
const identify = readFileSync(join(root, 'identification.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse)
const matches = new Map(identify.map((r) => [r.tag + '/' + r.name, r]))
assert.equal(rows.length, 12 * series.length)
assert.equal(frames.size, rows.length)
assert.equal(matches.size, rows.length)
assert.equal(identify.length, matches.size)
const names = []
for (const [name, summary, expected] of series) {
  names.push(name)
  const records = readdirSync(join(root, name)).filter((f) => f.endsWith('.json'))
  assert.equal(records.length, expected)
  const hashes = new Set()
  let images = 0,
    changes = 0
  for (const file of records) {
    const path = name + '/' + file.slice(0, -5)
    const raw = read(path)
    assert.match(raw.sha256, /^[a-f0-9]{64}$/)
    hashes.add(raw.sha256)
    if (!raw.api) continue
    assert.equal(raw.chrome, '159.0.8154.113')
    assert.match(raw.ac, /AC Power/)
    assert.equal(raw.clock.scale, 1)
    assert.deepEqual(
      raw.rows.map((r) => r.digest),
      reference.slice(0, 35).map((r) => r.source),
    )
    assert.equal(new Set(raw.rows.map((r) => r.pid)).size, 35)
    const film = frames.get(path)
    assert.ok(film, path)
    const recognition = matches.get(path)
    assert.ok(recognition, path)
    for (const phase of ['first', 'twoIntervals', 'middle', 'last']) {
      const { matches, misses, margin } = recognition[phase]
      assert.equal(matches + misses.length, 35)
      if (phase === 'twoIntervals' || phase === 'middle') {
        assert.equal(matches, 35, path + ' ' + phase)
        assert(margin > 0)
      }
    }
    assert.equal(film.first.length, 35)
    assert(film.first.every((v, i) => v >= 0 && v < film.indexes[i] && (!i || v > film.indexes[i - 1])))
    assert.equal(film.indexes.length, 35)
    assert(
      film.indexes.every(
        (v, i) =>
          Number.isSafeInteger(v) && v >= 0 && v < raw.film.count && (!i || v > film.indexes[i - 1]),
      ),
    )
    assert.equal(film.changes.length, 34)
    assert.equal(film.verified, 34)
    assert(film.changes.every((v) => v > 0))
    if (name !== 'baseline') assert.equal(film.compared.length, 35)
    images += film.indexes.length
    changes += film.verified
  }
  assert.equal(hashes.size, 1)
  assert.equal(images, 420)
  assert.equal(changes, 408)
  const recalculated = JSON.parse(
    execFileSync(process.execPath, [join(import.meta.dirname, 'summarize.mjs'), ...names], {
      encoding: 'utf8',
    }),
  )
  assert.deepEqual(recalculated, read('summary-' + summary))
  const passed = Object.fromEntries(Object.entries(recalculated).map(([key, v]) => [key, v.passed]))
  console.log(
    name,
    records.length,
    'runs,',
    images,
    'displayed revisions. Runs within budget out of six',
    JSON.stringify(passed),
  )
}
console.log(
  'Verified measurement integrity and geometry. This check does not perform observer validation.',
)
