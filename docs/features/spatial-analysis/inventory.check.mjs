// Run from the repository root with node --import tsx docs/features/spatial-analysis/inventory.check.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as features from '@everlight/rendering/features'
import * as material from '@everlight/rendering/material'
import * as lighting from '@everlight/rendering/lighting'
import { statistics } from '@everlight/rendering/representation'
import { field } from 'everlight-engine/field'
import * as operation from 'everlight-engine/operation'

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8').split(/\r?\n/)
const sections = new Set(
  '4.1 4.3 5.1 5.2 5.3 5.4 5.5 5.6 5.7 5.8 5.9 6.2 7.1 7.2 9.1 9.2 9.3 9.4 9.5 9.6 9.7 9.8 10 12.1 14.6 15.1 15.2 17 19'.split(
    ' ',
  ),
)
const headings = new Set([
  '표현',
  '속성',
  '함수 후보',
  '방식',
  '특화 기능',
  'Backend',
  '조회 유형',
  '데이터 유형',
  '시스템',
  '작업',
  '기능',
])
const expected = []
let section
for (const line of read('original.ko.txt')) {
  const title = /^(\d+(?:\.\d+)?)\.? /.exec(line)
  if (title) section = title[1]
  if (!sections.has(section) || !line.includes('\t')) continue
  const [name] = line.split('\t')
  if (!headings.has(name)) expected.push([section, name])
}

const paths = new Map()
const categories = { 직접: 0, 합성: 0, 공개: 0, 확장: 0, 신규: 0, 중복: 0 }
const actual = []
let domainFeatures = 0
section = undefined
for (const line of read('analysis-inventory.ko.md')) {
  if (line.startsWith('## ')) section = undefined
  const title = /^### (\d+(?:\.\d+)?) /.exec(line)
  if (title) section = title[1]
  if (!sections.has(section) || !line.startsWith('| `')) continue
  const [, names, kind, description, evidence] = line.split('|').map((x) => x.trim())
  assert.ok(Object.hasOwn(categories, kind) && description.length, line)
  const links = [...evidence.matchAll(/\]\(([^)#]+)#L(\d+)\)/g)]
  assert.ok(links.length, line)
  for (const [, file, n] of links) {
    if (!paths.has(file)) paths.set(file, read(file))
    assert.ok(paths.get(file)[Number(n) - 1]?.trim(), file + '#' + n)
  }
  for (const [, name] of names.matchAll(/`([^`]+)`/g)) {
    actual.push([section, name])
    if (section.startsWith('9.')) domainFeatures++
    if (section.startsWith('5.') || section === '7.1' || section === '10') categories[kind]++
  }
}
for (const id of sections) {
  const items = (rows) => rows.filter(([s]) => s === id).map(([, name]) => name)
  assert.deepEqual(items(actual), items(expected), id)
  assert.equal(new Set(items(actual)).size, items(actual).length, id)
}
assert.deepEqual(categories, { 직접: 23, 합성: 71, 공개: 7, 확장: 8, 신규: 2, 중복: 2 })
assert.equal(domainFeatures, 74)
assert.equal(actual.length, 305)

// The first domain proposal also uses names not found verbatim in the spatial tables.
const namesOf = (line) => [...line.matchAll(/`([^`]+)`/g)].map(([, name]) => name)
const texture = read('../composable-learning/texture-analysis/proposal.ko.md')
const requested = texture
  .slice(texture.indexOf('### 분석 함수 후보'), texture.indexOf('### 합성 규칙'))
  .filter((line) => line.startsWith('| '))
  .flatMap((line) => namesOf(line.split('|')[2]))
const common = new Set(
  actual.filter(([s]) => s.startsWith('5.') || s === '7.1' || s === '10').map(([, n]) => n),
)
const table = read('analysis-inventory.ko.md')
const extra = table
  .slice(table.indexOf('<a id="texture"></a>'), table.indexOf('## 검증 범위와 재현'))
  .filter((line) => line.startsWith('| `'))
  .flatMap((line) => {
    const [, names, kind, description, evidence] = line.split('|').map((x) => x.trim())
    assert.ok(Object.hasOwn(categories, kind) && description.length && evidence.includes(']('), line)
    return namesOf(names)
  })
assert.equal(requested.length, 47)
assert.equal(extra.length, 22)
assert.deepEqual(extra.toSorted(), requested.filter((n) => !common.has(n)).toSorted())

// Internal exports and public subpaths serve different callers.
for (const [api, names] of [
  [operation.collection, ['avg', 'sum', 'groupBy', 'zip', 'flatMap', 'sortBy', 'reduce']],
  [operation.geometry, ['area', 'volume', 'raycast', 'closestPoint', 'sampleNormal']],
  [field, ['gradient', 'divergence', 'curl']],
  [features, ['slopeRaster', 'curvatureRaster', 'resampleRaster', 'drain', 'rasterGradient']],
  [material, ['compareMaterial', 'createRasterProcessor', 'searchMaterials', 'gradeMaterialVotes']],
]) {
  for (const name of names) assert.equal(typeof api[name], 'function', name)
}
assert.ok(!('pearson' in material) && !('quantile' in material))
assert.ok(!('jacobian' in field))
assert.ok(!('compare' in lighting) && !('quality' in lighting))

// A band summary can discard the very frequency difference the profile seeks.
const n = 64
const wave = (f) =>
  Float64Array.from({ length: n * n }, (_, i) => Math.cos((2 * Math.PI * f * (i % n)) / n))
const analyze = (values) => statistics.spatial([{ id: 'tile', x: 0, y: 0, width: n, height: n, values }])
const a = analyze(wave(4)),
  b = analyze(wave(5))
const comparison = statistics.compareSpatial(a, b)
assert.ok(comparison.powerRatio !== null && comparison.powerRatio < 1e-12)
const lag8 = (result) => result.pairs.find((p) => p.dx === 8 && p.dy === 0).coefficient
const difference = Math.abs(lag8(a) - lag8(b))
assert.ok(difference > 0.29)
assert.equal(comparison.pass, false)
const complex = new Float64Array(2 * n * n)
wave(4).forEach((v, i) => {
  complex[2 * i] = v
})
features.createFourier(n).inverse(complex)
const power = complex.reduce((sum, v) => sum + v * v, 0) / n ** 4
assert.ok(Math.abs(power - 0.5) < 1e-12)
assert.ok(Math.abs(power - a.bands.reduce((sum, x) => sum + x, 0)) < 1e-12)
assert.throws(() =>
  statistics.spatial([{ id: 'partial', x: 0, y: 0, width: 1, height: 1, values: [1] }]),
)

// The grid width does not certify a shared coordinate frame.
const ramp = (x) =>
  features.createRaster(
    { columns: 4, rows: 4, spacing: 1, origin: [x, 0] },
    Float32Array.from({ length: 16 }, (_, i) => i % 4),
  )
const gradient = material.processRaster(ramp(0), [{ kind: 'gradient', axis: 'x' }], { edge: 'clamp' })
assert.deepEqual([...gradient.data.slice(0, 4)], [0.5, 1, 1, 0.5])
const combined = features.mapRasters([ramp(0), ramp(100)], ([u, v]) => u - v)
assert.ok(combined.data.every((value) => value === 0))
// Negative control. Deliberately break the immutable-source contract of the processor.
// A read of the same object is not a content check.
const original = ramp(0)
const stencil = [{ kind: 'gradient', axis: 'x' }]
const observe = material.createRasterProcessor(stencil)
const cached = observe(original)
const edited = features.editRaster(original, { x: 0, y: 0, width: 1, height: 1 }, (v) => v + 1)
original.data[0] += 1
assert.equal(observe(original), cached)
const fresh = material.processRaster(original, stencil)
assert.notEqual(cached.data[0], fresh.data[0])
assert.deepEqual(observe(edited).data, fresh.data)
assert.throws(() => material.processRaster(ramp(0), [{ kind: 'distance', threshold: 4 }]))
console.log({
  items: actual.length,
  textureNames: requested.length,
  domainFeatures,
  categories,
  sourceFiles: paths.size,
  power,
  comparison,
  difference,
  staleAndFresh: [cached.data[0], fresh.data[0]],
  gradient: [...gradient.data.slice(0, 4)],
})
