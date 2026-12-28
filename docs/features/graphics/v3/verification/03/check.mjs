// Independence boundary: no engine imports. Check the source list, delivery records,
// native dimensions and readbacks, and report (never silently waive) scale misses.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
const bytes = (path) => readFileSync(new URL(path, import.meta.url))
const text = (path) => bytes(path).toString('utf8')
const hash = (x) => createHash('sha256').update(x).digest('hex')
const manifest = JSON.parse(text('manifest.json'))
for (const group of [manifest.inputs, manifest.engine]) {
  assert(group.items.length > 0)
  assert.equal(hash(JSON.stringify(group.items)), group.digest)
  for (const file of group.items) {
    assert(/^(examples\/rendering\/valley|packages\/rendering\/src\/far)\/[\w/-]+\.ts$/.test(file.path))
    const original = bytes('../../../../../../' + file.path)
    assert.equal(file.bytes, original.length, file.path)
    assert.equal(file.sha256, hash(original), file.path)
  }
}
assert.deepEqual(
  manifest.declarations.map((d) => d.id),
  ['outcrop', 'population'],
)
for (const { profiles } of manifest.declarations) {
  assert.deepEqual(
    profiles.map((p) => p.compute),
    [true, false],
  )
  for (const p of profiles) {
    assert(p.plan && p.work)
    assert.equal(p.passes.includes('far.traceBricks'), p.compute)
    assert.equal(p.passes.includes('far.select'), p.compute)
    assert(p.passes.includes('far.surface') && p.passes.includes('far.identify'))
  }
}
const records = (file) =>
  text(file + '.ndjson')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
const ledger = (file) =>
  text('../../' + file + '.ko.md')
    .split('\n')
    .filter((s) => /^\| [1-8]\.\d\d \|/.test(s))
    .map((s) =>
      s
        .split('|')
        .slice(1, -1)
        .map((s) => s.trim()),
    )
const design = ledger('techniques')
const delivered = ['delivery', 'delivery-space', 'delivery-surface'].flatMap(ledger)
const names = [...text('../../sources/technologies.ko.md').matchAll(/^- (.+)$/gm)].map((m) => m[1])
assert.equal(names.length, 83)
assert.deepEqual(
  design.map((r) => r[1]),
  names,
)
assert.equal(new Set(design.map((r) => r[0])).size, 83)
assert.deepEqual(delivered.map((r) => r[0]).sort(), design.map((r) => r[0]).sort())
for (const [id, ...cells] of delivered) {
  assert(cells.at(-1).length > 10, id)
  if (cells.length > 1) assert.equal(cells[0], design.find((d) => d[0] === id)[1])
}
for (const [mode, n] of Object.entries({ 공통: 51, 선택: 21, 대조: 10, 제약: 1 }))
  assert.equal(design.filter((r) => r[4] === mode).length, n)
for (const mode of ['P0', 'P1']) assert.equal(design.filter((r) => r[2] === mode).length, 6)
for (let k = 1; k <= 7; k++) assert(design.some((r) => r[3].split('·').includes(String(k))))
const raw = text('../../acceptance.ko.md').split('```json\n')[1].split('\n```')[0]
assert.equal(
  createHash('sha256').update(raw).digest('hex'),
  'db2f5d522e9dd9a557afa903f2954df85c5730285cde41074bf8fe0a5d6e7dc3',
)
const { minimum, budgetMiB, sizes, api } = JSON.parse(raw)
const small = records('native-tiles'),
  large = records('valley-tiles'),
  builds = records('build')
assert.equal(small.length, 4)
assert.equal(large.length, 20)
assert.equal(builds.length, 20)
const before = records('depth-before')
const scaled = records('native-scaled')
assert.equal(scaled.length, 4)
assert.deepEqual(
  before.map((r) => r.difference.depths),
  [544, 551],
)
const summary = []
for (const backend of api)
  for (const size of sizes) {
    const select = (rows, check = () => true) => {
      const matched = rows.filter((r) => r.api === backend && r.size?.[1] === size[1] && check(r))
      assert.equal(matched.length, 1, JSON.stringify({ backend, size, matched }))
      const [r] = matched
      assert.deepEqual(r.size, size)
      assert(!r.errors && !r.error)
      if (!r.id) {
        assert.deepEqual(r.actual, size)
        assert(r.owned > 0 && r.background >= 0 && r.owned + r.background === size[0] * size[1])
        assert.equal(r.unknown, 0)
        assert.equal(r.invalid, 0)
        assert(r.unique > 0 && r.unique <= r.owned)
        if (backend === 'webgpu') assert.equal(r.adapter[2], false)
      }
      return r
    }
    for (const name of ['D01', 'D07', 'D08', 'D20', 'valley']) select(builds, (r) => r.id === name)
    const r = select(small)
    assert.equal(r.voxelLocalScale, 1)
    assert.equal(r.metrics['render.far.rayFallbacks'], 0)
    const tiny = select(scaled)
    assert.equal(tiny.voxelLocalScale, 2 ** -17)
    assert.equal(tiny.metrics['render.far.rayFallbacks'], 0)
    assert.deepEqual(tiny.seen, r.seen)
    assert.deepEqual(tiny.difference, r.difference)
    assert.equal(r.metrics['render.far.assetBytes'], 0)
    assert.equal(r.metrics['render.far.instanceBytes'], 0)
    assert.equal(
      Object.values(r.seen).reduce((a, b) => a + b, 0),
      r.owned,
    )
    for (const key of ['ground', 'ledge0', 'ledge1', 'ledge2', 'ledge3']) assert(r.seen[key] > 0)
    if (backend === 'webgpu') {
      assert.equal(r.metrics['render.far.brickTiles'], 96)
      assert.deepEqual(r.difference, { owners: 0, depths: 0, worst: 0, mismatch: {} })
    }
    for (const [route, step] of [
      ['A', 0],
      ['B', 0],
      ['C', 120],
      ['C', 480],
      ['D', 240],
    ]) {
      const v = select(large, (r) => r.route === route && r.step === step)
      assert.equal(v.originals.population, minimum.world - Number(route === 'C' && step === 120))
      assert.equal(
        v.unique,
        Object.values(v.byForm).reduce((a, b) => a + b, 0),
      )
      assert.equal(v.direct, v.byForm.original + (v.byForm.trianglePage ?? 0))
      assert(v.direct <= v.originals.count && v.originals.count <= v.originals.population)
      if (backend === 'webgpu') {
        assert(v.metrics['render.far.branches'] > 0)
        assert(v.metrics['render.far.brickTiles'] > 0 && v.metrics['render.far.brickTiles'] <= 4096)
      }
      if (route === 'A') assert(v.originals.count >= minimum.frustum)
      if (route === 'B')
        summary.push({
          backend,
          size,
          direct: v.direct,
          shortfall: Math.max(0, minimum.direct - v.direct),
        })
    }
  }
const tested = {}
for (const [name, total] of Object.entries({ rendering: 750, gallery: 96, valley: 19, passage: 44 })) {
  const output = gunzipSync(bytes(name + '.log.gz')).toString('utf8')
  const field = (k) => Number(output.match(new RegExp('^ℹ ' + k + ' (\\d+)$', 'm'))?.[1])
  assert.equal(field('tests'), total)
  assert.equal(field('pass'), total)
  for (const key of ['fail', 'cancelled', 'skipped', 'todo']) assert.equal(field(key), 0)
  tested[name] = total
}
const max = Math.max(...large.map((r) => r.metrics['render.far.bytes']))
console.log(
  JSON.stringify(
    {
      techniques: design.length,
      tested,
      native: small.length,
      world: large.length,
      builds: builds.length,
      B: summary,
      withOverLimit: large.filter((r) => r.overLimit > 0).length,
      maxColdViewBytes: max,
      uploadLimit: budgetMiB.upload * 2 ** 20,
      withExcessUpload: large.filter((r) => r.metrics['render.far.bytes'] > budgetMiB.upload * 2 ** 20)
        .length,
      benchmark: 'unmeasured',
    },
    null,
    2,
  ),
)
