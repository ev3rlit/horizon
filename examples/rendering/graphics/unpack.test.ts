import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { route } from './route'
import { checkWindow, visibility } from './visibility'
import { unpack, verifyArchive, type Archive } from './unpack'

test('the compact timeline keeps repeated work, zero spans and absent results distinct', () => {
  const names = ['geometry.draw', 'shadow.sun']
  assert.deepEqual(unpack(names, [[0, 3000, 7000], [1], [0, 8000, 8000]]), [
    { label: names[0], begin: 0.003, end: 0.007, milliseconds: 0.004 },
    { label: names[1], begin: 0, end: 0, milliseconds: null },
    { label: names[0], begin: 0.008, end: 0.008, milliseconds: 0 },
  ])
  for (const row of [[0, 1, 0], [1, 0], [2], [0, 1.5, 3], [1, -1, 3], []])
    assert.throws(() => unpack(names, [row]))
})

test('the archived image, independent depth and GPU timings must reproduce their summaries', () => {
  const path = new URL(
    '../../../docs/features/graphics/v1/measurements/webgpu-720-native-baseline.json.gz',
    import.meta.url,
  )
  const record: Archive = JSON.parse(gunzipSync(readFileSync(path)).toString())
  const data = record.capture.data
  assert.equal(data.kind, 'capture')
  const { surfaces, detail, ...counts } = verifyArchive(record, record)
  assert.equal(surfaces.bed.count, 26408)
  assert.equal(surfaces.raised.count, 938)
  assert.ok(surfaces.raised.maxHeightMm < 0.05)
  assert.deepEqual(detail, [60, 120, 60])
  assert.deepEqual(counts, {
    samples: 33405,
    contacts: 27346,
    pixels: 240,
    valid: 1200,
  })
  const row = data.pixels[0]
  const luminance = row.values.still[0]
  row.values.still[0] += 100
  assert.throws(() => verifyArchive(record, record), /Luminance/)
  row.values.still[0] = luminance
  const layer = row.values.layers[0]
  row.values.layers[0] = 0
  assert.throws(() => verifyArchive(record, record), /Depth/)
  row.values.layers[0] = layer
  const stats = record.runs[0].data.resources
  record.runs[0].data.resources = { ...stats, textures: 1 }
  assert.throws(() => verifyArchive(record, record), /Unreleased road/)
  record.runs[0].data.resources = stats
  record.runs[0].data.measures[route.warm].timing.passes = []
  assert.throws(() => verifyArchive(record, record), /Missing pass times/)
})

test('a valid level bed cannot hide a lost displacement or a stale window', () => {
  const coverage = visibility()
  const row = { seq: 120, center: -1, revision: 121, patches: 142 }
  checkWindow(row)
  assert.throws(() => checkWindow({ ...row, center: 0 }), /window/)
  assert.throws(() => checkWindow({ ...row, revision: 1 }), /window/)
  assert.throws(() => checkWindow({ ...row, patches: 0 }), /window/)
  coverage.frame(row.seq, [[4, 'bed', 0.01, 0.4]], [0.01])
  assert.equal(coverage.surfaces.bed.maxHeightMm, 0)
  assert.deepEqual(coverage.detail, [0, 0, 0])
  coverage.frame(row.seq + 1, [[4, 'raised', 0.01, 0.4]], [0.01])
  assert.deepEqual(coverage.detail, [0, 1, 0])
  assert.equal(coverage.surfaces.raised.maxHeightMm, 62.5)
})
