// Documentation check only. No proposed production paths should be imported here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const inventory = read('analysis-inventory.ko.md').split('\n')
const original = read('original.ko.txt')
const coverage = read('coverage.ko.md')
const acceptance = read('acceptance.ko.md')
const contract = read('contract.ko.md')
const steps = read('development.ko.md')
const texture = read('../composable-learning/texture-analysis/proposal.ko.md')
const key = (section, name) => section + ' / ' + name
const names = (text) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1])
const expected = new Map()
const math = new Map()
const aliases = new Map()
let section = ''
for (const [i, line] of inventory.entries()) {
  if (line.startsWith('## ')) section = line.includes('함수 47개') ? 'texture' : ''
  if (line.startsWith('### ')) section = line.split(' ')[1]
  const [, label, status] = line.split('|').map((s) => s.trim())
  if (!line.startsWith('| ') || !/^(직접|합성|공개|확장|신규|중복)$/.test(status)) continue
  if (!section && !label.includes('`')) expected.set(key('보충', label), i + 1)
  for (const n of names(label)) {
    if (section === 'texture') {
      aliases.set(n, i + 1)
    } else if (section) {
      assert.ok(original.includes(n), n)
      const k = key(section, n)
      assert.ok(!expected.has(k), k)
      expected.set(k, i + 1)
      if (/^(5\.\d|7\.1|10)$/.test(section)) math.set(n, { status, line: i + 1 })
    }
  }
}
assert.equal(math.size, 113)
assert.equal([...math.values()].filter((x) => x.status === '합성').length, 71)
assert.equal([...expected.keys()].filter((k) => k.startsWith('보충')).length, 12)
assert.equal(expected.size, 317)
assert.equal(aliases.size, 22)
const rows = texture
  .split('\n')
  .filter((l) => /^\| (색상·통계|주파수|공간|구조|PBR 표면|지각 특성) \| `/.test(l))
assert.equal(rows.length, 6)
for (const [index, row] of rows.entries()) {
  for (const n of names(row.split('|')[2])) {
    const number = math.get(n)?.line ?? aliases.get(n)
    assert.ok(number, n)
    expected.set(key('TA' + (index + 1), n), number)
  }
}
assert.equal(expected.size, 364)
const found = new Set()
for (const line of coverage.split('\n').filter((l) => l.includes('](analysis-inventory.ko.md#L'))) {
  const [, section, entries, phase, test] = line.split('|').map((s) => s.trim())
  const a = Number(test.match(/^\[A(\d+)\]/)[1])
  const p = a <= 11 ? 0 : a <= 16 ? 1 : a <= 23 ? 2 : 3
  const id = 'a' + String(a).padStart(2, '0')
  assert.ok(
    test.includes('(acceptance.ko.md#' + id + ')') && acceptance.includes('id="' + id + '"'),
    line,
  )
  assert.ok(
    phase.includes('[P' + p + '](development.ko.md#p' + p + ')') && steps.includes('id="p' + p + '"'),
    line,
  )
  const [, d, anchor] = phase.match(/\[D([1-7])\]\(contract\.ko\.md#(\w+)\)/)
  assert.equal(anchor, ['', 'decision', 'source', 'math', 'run', 'record', 'domains', 'learning'][+d])
  assert.ok(contract.includes('id="' + anchor + '"'))
  for (const [, n, num] of entries.matchAll(/\[`([^`]+)`\]\(analysis-inventory\.ko\.md#L(\d+)\)/g)) {
    const k = key(section, n)
    assert.ok(!found.has(k), k)
    assert.equal(expected.get(k), Number(num), k)
    found.add(k)
  }
}
assert.deepEqual(found, new Set(expected.keys()))
const anchors = [...acceptance.matchAll(/<a id="a(\d\d)">/g)].map((m) => Number(m[1]))
assert.deepEqual(
  anchors,
  Array.from({ length: 30 }, (_, i) => i + 1),
)
const examples = [...contract.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]))
assert.deepEqual(
  examples.map((x) => x.schema),
  ['spatial-profile', 'spatial-descriptor', 'spatial-evaluation'],
)
const result = JSON.parse(read('contract-results.json'))
assert.equal(result.extractions, Object.keys(result.results).length)
assert.equal(result.additionalExtractions, 0)
const descriptor = examples[1].features.contrast
assert.ok(Math.abs(descriptor.value - result.results.terrain10.tails.delta) < 1e-6)
const [rough, soil] = examples[2].checks
assert.ok(
  result.comparison.distance > rough.max && descriptor.value >= soil.min && descriptor.value <= soil.max,
)
console.log('OK: 305 inventory entries + 12 supplemental + 47 material, D1-D7, A01-A30, 3 JSON examples')
