// Check the analysis against the archived text, nearby source files and raw measurements.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const base = dirname(fileURLToPath(import.meta.url))
const read = (path) => readFileSync(resolve(base, path), 'utf8')
const raw = read('original.ko.txt')
const proposal = read('proposal.ko.md')
const algebra = read('analysis-algebra.ko.md')
const evidence = read('analysis-evidence.ko.md')
const index = read('README.md')
const names = (text, pattern) => Array.from(text.matchAll(pattern), (m) => m[1])
assert.equal(
  createHash('sha256').update(raw).digest('hex'),
  '634a1114326271a037be2ec946a7c955d1b7cb498f491022338591b83f8eaf80',
)
const chapters = names(raw, /^# \*\*(\d+\. [^\n]+?)\*\*$/gm)
assert.equal(chapters.length, 31)
assert.deepEqual(names(proposal, /^## (\d+\. [^\n]+?)$/gm), chapters)
assert.deepEqual(names(proposal, /^### (P\d) ·/gm), ['P0', 'P1', 'P2', 'P3', 'P4'])
assert.deepEqual(proposal.match(/https:\/\/[^\s)]+/g), raw.match(/https:\/\/[^\s)]+/g))
function operations(text, end) {
  const section = text.slice(text.indexOf('8.1 생성 및 정의'), text.indexOf(end))
  const groups = section.split(/^#{2,3} (?:\*\*)?8\.\d /gm)
  return groups.map((group) =>
    group
      .split('\n')
      .filter((line) => line.startsWith('| `'))
      .flatMap((line) => {
        if (text === algebra) assert.ok(/[①②③④⑤⑥]/.test(line) && line.includes('](..'), line)
        return names(line.split('|')[1], /`([^`]+)`/g)
      }),
  )
}
const candidates = operations(raw, '# **9. Field Coupling')
assert.deepEqual(
  candidates.map((items) => items.length),
  [9, 14, 11, 13, 12, 11],
)
assert.deepEqual(operations(proposal, '<a id="s9">'), candidates)
assert.deepEqual(operations(algebra, '<a id="counterexamples">'), candidates)
for (const suffix of ['', '-engine', '-algebra', '-domains', '-runtime', '-evidence'])
  assert.ok(index.includes('](analysis' + suffix + '.ko.md)'))
let links = 0,
  anchors = 0
const pages = [
  ...readdirSync(base).filter((name) => name.endsWith('.md')),
  '../README.md',
  '../../records/history.ko.md',
]
for (const page of pages) {
  const full = resolve(base, page)
  const content = read(page)
  const local = dirname(full) === base
  const data = local
    ? content
    : content
        .split('\n')
        .filter((line) => line.includes('virtualized-field/'))
        .join('\n')
  if (!local) assert.ok(data.includes('virtualized-field/'))
  if (local) {
    assert.ok(data.endsWith('\n') && !/[ \t]+$/m.test(data), page)
    assert.equal((data.match(/^```/gm) ?? []).length % 2, 0, page)
    const ids = names(data, /<a id="([^"]+)"/g)
    assert.equal(ids.length, new Set(ids).size, page)
    let width = 0
    for (const line of data.split('\n')) {
      if (!line.startsWith('|')) {
        width = 0
        continue
      }
      const count = line.match(/(?<!\\)\|/g).length
      if (!width) width = count
      assert.equal(count, width, page + ' ' + line)
    }
  }
  for (const entry of names(data, /\]\(([^\s)]+)\)/g)) {
    if (/^https?:/.test(entry)) continue
    const [target, anchor] = entry.split('#')
    const file = target ? resolve(dirname(full), target) : full
    assert.ok(statSync(file).isFile(), entry)
    links++
    if (!anchor) continue
    anchors++
    const body = read(file)
    if (/^L\d+$/.test(anchor)) {
      const line = Number(anchor.slice(1))
      assert.ok(line > 0 && line <= body.trimEnd().split('\n').length, entry)
    } else assert.ok(body.includes('id="' + anchor + '"'), entry)
  }
}
const cost = JSON.parse(read('analysis-cost.json'))
const measuredRows = evidence.split('\n').filter((s) => /^\| (VFX|적분|이류) \|/.test(s))
const measurements = [
  ...cost.vfx.map((r) => r.readInto),
  ...cost.volume.map((r) => r.integrate),
  ...cost.volume.map((r) => r.advect),
]
assert.equal(measuredRows.length, 9)
measurements.forEach((sample, i) => {
  const sorted = sample.ms.slice().sort((a, b) => a - b)
  assert.equal(sorted.length, 21)
  assert.equal(sample.median, sorted[10])
  assert.equal(sample.p95, sorted[19])
  const row = measuredRows[i].split('|').map((s) => s.trim())
  assert.deepEqual(row.slice(3, 6), [
    String(sample.batch),
    sample.median.toFixed(6),
    sample.p95.toFixed(6),
  ])
})
assert.equal(cost.hypothetical.length, 5)
for (const row of cost.hypothetical) {
  assert.equal(row.state, row.n * 32)
  assert.equal(row.double, row.state * 2)
  assert.equal(row.bytesPerSecond, row.double * 60)
  assert.equal(row.chunks128MiB, Math.ceil(row.state / 2 ** 27))
  assert.equal(row.active1pct, row.state / 100)
}
console.log({
  chapters: chapters.length,
  candidates: candidates.flat().length,
  links,
  anchors,
  measurements: measurements.length,
})
