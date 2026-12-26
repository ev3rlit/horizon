import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { route } from './route'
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
  assert.deepEqual(verifyArchive(record, record), {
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
  record.runs[0].data.measures[route.warm].timing.passes = []
  assert.throws(() => verifyArchive(record, record), /Missing pass times/)
})
