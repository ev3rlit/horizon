import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { footprint, inspectTurns, readTurns } from './turn-check.mjs'
import { plane, unpack } from './pixels.mjs'
import { rays } from './turn-depth.mjs'

test('the four corners surrounding a jittered centre must all see background', () => {
  for (const up of [false, true]) {
    const width = up ? 214 : 320,
      height = up ? 120 : 180
    const depth = new Float32Array(width * height).fill(0.005)
    const x = 190,
      y = 75,
      seq = 1
    const u = ((x + 0.5) * width) / 320 - 0.25 - 0.5
    const v = ((y + 0.5) * height) / 180 + 1 / 6 - 0.5
    assert.equal(footprint(depth, seq, x, y, up), true)
    for (const a of [Math.floor(u), Math.ceil(u)])
      for (const b of [Math.floor(v), Math.ceil(v)]) {
        depth[a + width * b] = 0.01
        assert.equal(footprint(depth, seq, x, y, up), false)
        depth[a + width * b] = 0.005
      }
  }
})
test('an exactly aligned column excludes the opposite neighbour', () => {
  const d = new Float32Array(320 * 180).fill(0.005)
  d[50 * 320 + 80] = 0.01
  assert.equal(footprint(d, 0, 81, 50, false), true)
  assert.equal(footprint(d, 0, 80, 50, false), false)
})

test('recompute the emitted RGB, depth and history on every turn for both drivers', () => {
  const data = readTurns()
  const gl = inspectTurns('webgl2', data.webgl2)
  const gpu = inspectTurns('webgpu', data.webgpu)
  assert.deepEqual(gl, gpu)
  for (const [key, changes] of [
    ['taa', 17231],
    ['up', 22382],
  ]) {
    const r = gpu[key]
    assert(r.pass)
    assert.equal(r.changed, changes)
    assert.equal(r.wrongSide + r.atRest + r.unsupported + r.worse, 0)
    assert.equal(r.rgb.absolute.n, 320 * 180 * 3 * 240)
    assert.deepEqual(r.covered.before, r.covered.after)
    assert.equal(r.exposed.before.n, 124569)
    assert(r.exposed.after.p95 < r.exposed.before.p95)
    for (const lane of Object.values(r.lanes)) {
      assert(lane.changed > 0 && lane.covered.pass && lane.exposed.pass)
    }
  }
  const g = gpu.geometry
  assert.equal(g.reference.sides, 35586)
  assert.deepEqual(g.taa, g.taaFresh)
  assert.deepEqual(g.up, g.upFresh)
  assert.equal(g.up.rgbSpread, 1)
  assert(g.taa.linearSpread > 0)
  const capture = unpack(data.webgpu.reference.data.rows[60].captures)
  const depth = plane(capture['scene.depth'], 320, 180, 1)
  assert(rays(depth, 320, 180, 60, 'reference').sides > 0)
  for (const v of [0.04 / 6, NaN, 0.01]) {
    const bad = depth.slice()
    bad[0] = v
    assert.throws(() => rays(bad, 320, 180, 60, 'reference'))
  }
})
test('reused payloads still carry a separate digest for every capture session', () => {
  const record = JSON.parse(
    gunzipSync(readFileSync('docs/features/graphics/v1/measurements/recovery/turn.json.gz')),
  )
  assert.equal(record.records.length, 10)
  const rows = record.records[0].record.data.rows
  rows[60].captures = rows[0].captures
  assert.throws(() => readTurns(record))
})
