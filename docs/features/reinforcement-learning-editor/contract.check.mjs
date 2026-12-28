// Check the design examples without importing the editor, starting a run or loading a model.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const document = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const contract = document('contract.ko.md')
const cases = (text) => [...text.matchAll(/^\| (P[0-5]-[A-D] · [^|]+) \|/gm)].map((m) => m[1])
const expected = cases(document('development.ko.md'))
assert.deepEqual(cases(contract), expected)
assert.deepEqual(
  expected.map((name) => name.split(' ')[0]),
  Array.from({ length: 24 }, (_, i) => 'P' + Math.floor(i / 4) + '-' + 'ABCD'[i % 4]),
)
const examples = [...contract.matchAll(/^```json\n([\s\S]*?)^```/gm)].map((m) => JSON.parse(m[1]))
assert.equal(examples.length, 2)
const [sample, bench] = examples
assert(sample.allowed.includes(sample.action))
assert(!sample.nextAllowed.includes(sample.action))
const count = bench.steps * bench.slots.length
assert.equal(count, 64)
assert.equal(bench.journeys * 4, count)
assert.equal(bench.steps % bench.slots.length, 0)
assert.equal(bench.slowAckMs, 1000)
assert.equal(bench.workers, 2)
assert.equal(sample.fields * Float32Array.BYTES_PER_ELEMENT * count, 433664)
assert.deepEqual(bench.warmup, ['B', 'N', 'S'])
assert.equal(bench.warmup.length + 2 * bench.pairs.length, 23)
for (const treatment of ['N', 'S']) {
  const pairs = bench.pairs.filter((pair) => pair.includes(treatment))
  assert.deepEqual(
    pairs,
    Array.from({ length: 5 }, (_, i) => (i % 2 ? treatment + 'B' : 'B' + treatment)),
  )
}
const visits = Array.from({ length: bench.selections }, (_, i) => (i * bench.stride) % count)
assert.deepEqual(visits.slice(0, 4), [0, 17, 34, 51])
assert.equal(new Set(visits.slice(0, count)).size, count)
assert.equal(visits.length, 100)
assert.deepEqual(visits.slice(count), visits.slice(0, 36))

// Synthetic equal-sized runs. Use paired elapsed times to keep the 5% boundary exact.
const sorted = (values) => values.toSorted((a, b) => a - b)
const drops = [
  [950, 1000],
  [1800, 2000],
  [1100, 1000],
  [800, 1000],
  [980, 1000],
].map(([base, watched]) => (100 * (watched - base)) / watched)
assert.deepEqual(sorted(drops), [-10, 2, 5, 10, 20])
assert.equal(sorted(drops)[2], bench.maxDropPercent)
assert.equal(bench.rank, Math.ceil(0.95 * visits.length))
const delays = Array.from({ length: visits.length }, (_, i) => 255 - i)
assert.equal(sorted(delays)[bench.rank - 1], bench.maxP95Ms)
assert(sorted(delays)[bench.rank] > bench.maxP95Ms)
assert.equal(bench.maxChanges, 3)
console.log('Design only: 24 cases, 23 runs per version, 100 visits, paired median and p95 boundaries')

if (process.argv[2]) {
  const read = (path) => readFileSync(join(process.argv[2], path), 'utf8')
  assert.equal(JSON.parse(read('inputs.json')).id, sample.runId)
  const report = JSON.parse(read('run/train.json'))
  assert.equal(report.modelSeed, bench.modelSeed)
  assert.equal(report.episodes, bench.journeys)
  assert.deepEqual(Object.keys(report.schedule), bench.slots)
  const lines = read('run/records.ndjson').split('\n')
  assert.equal(lines.pop(), '')
  const sizes = lines.map((line) => Buffer.byteLength(line) + 1)
  const pages = sizes.map((_, i) => sizes.slice(i, i + 32).reduce((sum, n) => sum + n, 0))
  assert.deepEqual([sizes.length, Math.max(...sizes), Math.max(...pages)], [84, 8122, 240269])
  const tuple = (t) => [t.slot, t.generation, t.episode, t.decision]
  const mask = (point) => point.mask.flatMap((ok, i) => (ok ? [i] : []))
  const rows = lines.map(JSON.parse)
  const find = (key) => {
    const matches = rows.filter(
      (r) => r.session === report.session && JSON.stringify(tuple(r.token)) === JSON.stringify(key),
    )
    assert.equal(matches.length, 1)
    return matches[0]
  }
  const input = find(sample.previous).event.point
  const result = find(sample.result)
  assert.deepEqual(tuple(result.previous), sample.previous)
  assert.equal(result.request, sample.request)
  assert.equal(result.event.seed, sample.seed)
  assert.equal(result.event.action, sample.action)
  assert.equal(input.observation.length, sample.fields)
  assert.deepEqual(mask(input), sample.allowed)
  assert.deepEqual(mask(result.event.point), sample.nextAllowed)
  const transitions = JSON.parse(read('run/transitions.json'))
  assert.equal(transitions.length, count)
  const order = (a, b) =>
    a.generation - b.generation ||
    a.decision - b.decision ||
    bench.slots.indexOf(a.slot) - bench.slots.indexOf(b.slot)
  transitions.sort(order).forEach((t, i) => {
    const slot = i % bench.slots.length
    assert.equal(t.slot, bench.slots[slot])
    const generation = 1 + Math.floor(i / (4 * bench.slots.length))
    assert.equal(t.generation, generation)
    assert.equal(t.episode, generation)
    assert.equal(t.seed, bench.firstSeed + (generation - 1) * bench.slots.length + slot)
    assert.equal(t.seed, report.schedule[t.slot][generation - 1])
    assert.equal(t.decision, 1 + (Math.floor(i / bench.slots.length) % 4))
  })
  assert.deepEqual(tuple(transitions[0]), sample.result)
  assert.equal(transitions[0].request, sample.request)
  for (const [name, value] of Object.entries(sample.python)) {
    assert.equal(result.event.point[name], value)
    assert.equal(transitions[0][name], value)
  }
  console.log('Existing example only: first edge, Python row, 64 ordered transitions and page sizes')
}
