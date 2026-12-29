// Replay the four original examples, the open surfaces and the highest increases
// in the native normal-slope error. This last subset was selected after measurement.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { hash, lines, read } from './reference.mjs'
const file = (name) => new URL(name, import.meta.url)
const round = (x) => +x.toFixed(5)
const roles = ['question', 'aperture', 'postselected']
function selection() {
  const ids = read(file('native-cards.json')).map((x) => x.id)
  const open = read(file('openings.json')).rows.map((r) => r.id)
  const [head, ...rows] = readFileSync(file('native-slope.tsv'), 'utf8')
    .trim()
    .split('\n')
    .map((r) => r.split('\t'))
  const readKey = (r, k) => r[head.indexOf(k)]
  const high = rows
    .filter((r) => readKey(r, 'outcome') === 'farther')
    .sort((a, b) => +readKey(b, 'errorChange') - readKey(a, 'errorChange'))
    .slice(0, 15)
    .map((r) => readKey(r, 'id'))
  assert.deepEqual([ids.length, open.length, high.length], [4, 5, 15])
  const set = new Map([ids, open, high].flatMap((list, i) => list.map((id) => [id, roles[i]])))
  assert.equal(set.size, 24)
  return set
}
const normSummary = (list) => {
  const sorted = list.filter(Number.isFinite).sort((a, b) => a - b)
  return sorted.length
    ? { n: sorted.length, median: sorted[Math.ceil(sorted.length * 0.5) - 1], max: sorted.at(-1) }
    : null
}
const gap = (a, b) => (a === null || b === null ? null : round(Math.abs(a - b)))
export function compareCPU(cpu, gpu, cohort) {
  const { samples, source, ...meta } = cpu
  const { browser, script, samples: other, source: reference, ...candidate } = gpu
  assert.deepEqual(meta, candidate, cpu.id)
  assert.deepEqual(source, reference, cpu.id)
  assert.equal(meta.transfer, 'checked')
  assert.equal(samples.length, 2)
  assert.equal(other.length, 4)
  const pairs = []
  for (const [k, c] of samples.entries()) {
    assert.equal(c.backend, 'cpu')
    for (const [l, label] of ['webgpu', 'webgl2'].entries()) {
      const g = other[2 * l + k]
      assert.deepEqual([g.key, g.digest, g.backend, g.side], [c.key, c.digest, label, c.side])
      const difference = gap(g.emss, c.emss)
      pairs.push({
        id: meta.id,
        cohort,
        side: g.side,
        backend: label,
        grade: [c.status, g.status],
        emss: [c.emss, g.emss],
        difference,
        maxComponentGap: normSummary(c.scores.map((x, i) => gap(x, g.scores[i])))?.max ?? null,
        p90: [c.p90, g.p90],
        slopeGap: gap(c.p90, g.p90),
        openingGap: c.opening == null ? null : gap(c.opening, g.opening),
        visibleDifference: g.visible - c.visible,
      })
    }
  }
  return pairs
}
const summarize = (pairs) => ({
  comparisons: pairs.length,
  decisionsChanged: pairs
    .filter((p) => p.grade[0] !== p.grade[1])
    .map((p) => [p.id, p.side, p.backend, ...p.grade]),
  emssGap: normSummary(pairs.map((p) => p.difference)),
  componentGap: normSummary(pairs.map((p) => p.maxComponentGap)),
  slopeGap: normSummary(pairs.map((p) => p.slopeGap)),
  apertureGap: normSummary(pairs.map((p) => p.openingGap)),
})
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const ids = selection(),
    root = process.argv[2]
  if (root === 'ids') {
    console.log([...ids.keys()].join(' '))
    process.exit(0)
  }
  const noFiles = root === 'offline'
  const cpu = new Map(
    (noFiles
      ? lines('cpu-observations.jsonl')
      : [...ids.keys()].map((id) => read(join(root, 'inspection', 'controls', id + '.json')))
    ).map((r) => [r.id, r]),
  )
  assert.equal(cpu.size, 24)
  if (!noFiles)
    for (const [id, record] of cpu) {
      const channel = [record.source.images, ...record.samples.map((s) => s.images)]
      for (const [k, side] of ['original', 'before', 'after'].entries()) {
        const webp = readFileSync(join(root, 'inspection', 'controls', id + '-' + side + '.webp'))
        assert.equal(hash(webp), channel[k].webp)
        if (!k) continue
        const path = join(root, 'native', side, id)
        const raw = read(path + '.json')
        const s = record.samples[k - 1]
        assert.deepEqual(
          [raw.id, raw.key, raw.extentM, raw.width, raw.height, raw.sha256],
          [id, s.key, record.extentM, record.width, record.height, s.raw],
        )
        assert.equal(hash(readFileSync(path + '.bin')), s.raw)
      }
    }
  const gpu = new Map(lines('grid-observations.jsonl').map((r) => [r.id, r]))
  const pairs = [...ids].flatMap(([id, role]) => compareCPU(cpu.get(id), gpu.get(id), role))
  const report = {
    scope:
      '1K plane seed 7, angles in degrees, CPU then device. Developer references only. Postselected by the 15 worst increases in absolute P90 error on the compact path.',
    ...summarize(pairs),
    cohorts: Object.fromEntries(
      roles.map((role) => [role, summarize(pairs.filter((r) => r.cohort === role))]),
    ),
    pairs,
  }
  for (const [name, text] of Object.entries({
    'cpu-observations.jsonl': [...ids.keys()].map((id) => JSON.stringify(cpu.get(id)) + '\n').join(''),
    'cpu-controls.json': JSON.stringify(report, null, 2) + '\n',
  })) {
    if (noFiles) assert.equal(hash(text), hash(readFileSync(file(name))))
    else writeFileSync(file(name), text)
  }
  console.log(summarize(pairs))
}
