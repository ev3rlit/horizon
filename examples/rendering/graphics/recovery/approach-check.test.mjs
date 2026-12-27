import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import {
  acceptFloor,
  geometry,
  sampleAt,
  checkCycles,
  inspectFloor,
  replayFloorChanges,
} from './approach-check.mjs'

test('both jitter axes map onto the revealed flat set with a one-texel margin', () => {
  const phase = sampleAt(0, 0, 0, true)
  assert.equal(phase.k, 3 * 38 + 2)
  assert(Math.abs(phase.b - 1 / 3) < 1e-10)
  const depth = Float32Array.from({ length: 38 * 20 }, (_, i) => {
    const y = 83 + Math.floor(i / 38) + 0.5 + 1 / 6
    return (0.04 * (y - 60)) / (60 * Math.sqrt(3) * 1.35)
  })
  assert(geometry(depth, 214, 120, 0, true) < 1e-5)
  assert.throws(() => geometry(depth, 214, 120, 0, false))
  depth[33] = 0.00001
  assert.throws(() => geometry(depth, 214, 120, 0, true))
  for (let seq = 48; seq < 168; seq++)
    for (const [x, y] of [
      [0, 0],
      [47, 0],
      [0, 19],
      [47, 19],
    ]) {
      const k = sampleAt(x, y, seq, true).k
      assert(k >= 39 && k + 39 < 38 * 20)
    }
})

test('an improvement in one direction cannot mask a reversal or display regression', () => {
  const pair = () => ({ resolved: { mean: 3, p95: 10 }, treatment: { mean: 2, p95: 9 } })
  const result = { phases: { advance: pair(), reverse: pair(), moving: pair() } }
  const rgb = { absolute: { p99: 1 }, still: { mean: 0.25, p99: 1 }, travel: { mean: 0, p99: 0 } }
  assert(acceptFloor(result, rgb).pass)
  result.phases.reverse.treatment.mean = 3.01
  assert(!acceptFloor(result, rgb).pass)
  result.phases.reverse = pair()
  rgb.travel.p99 = 2
  assert(!acceptFloor(result, rgb).pass)
  rgb.travel.p99 = 1
  result.phases.moving.treatment.p95 = 9.001
  assert(!acceptFloor(result, rgb).pass)
})

const read = (api, version = 'approach') =>
  JSON.parse(
    gunzipSync(
      readFileSync(
        'docs/features/graphics/v1/measurements/recovery/' + version + '-' + api + '.json.gz',
      ),
    ),
  )

test('all four static and four rolling cycles appear even at zero charge', () => {
  const rows = read('webgpu').records.full.data.rows
  const cycles = rows[48].cycles
  checkCycles(cycles, 48, rows[47].cycles)
  for (const mutate of [
    (a) => a.splice(0, 1),
    (a) => a[0][2]++,
    (a) => {
      a[3][1] = 1
    },
    (a) => {
      a[3][2] = 4
    },
    (a) => a.reverse(),
  ]) {
    const data = structuredClone(cycles)
    mutate(data)
    assert.throws(() => checkCycles(data, 48, rows[47].cycles))
  }
})
for (const api of ['webgpu', 'webgl2']) {
  test('the bright floor is present before sharpening on ' + api, () => {
    const { records } = read(api)
    const { highlights, phases, depthError } = inspectFloor(api, records)
    assert.deepEqual(
      Object.values(highlights).map((v) => v.count),
      [0, api === 'webgpu' ? 727 : 726, 0, 0, 0],
    )
    const peak = highlights.advance.worst
    assert.deepEqual([peak.seq, peak.x, peak.y], [99, 179, 133])
    assert(phases.advance.current.p95 < 33 && phases.advance.accumulated.p95 > 650)
    assert(phases.moving.resolved.n === 61440 && depthError < 0.00011)
    records.coarse.data.rows[120].z = 0
    assert.throws(() => inspectFloor(api, records))
  })
}

for (const api of ['webgpu', 'webgl2']) {
  test('highlight limits preserve the histories and improve the moving reference on ' + api, () => {
    const a = read(api).records,
      b = read(api, 'limited')
    const result = inspectFloor(api, a, 'limited', b.records)
    const ref = replayFloorChanges(a, b.records, b.changes, b.rgb)
    const check = acceptFloor(result, b.rgb)
    assert(check.pass && check.reduction > 0.12)
    assert.equal(b.rgb.same, 92)
    assert.equal(b.rgb.absolute.n, 320 * 180 * 3 * 120)
    assert.equal(b.rgb.still.max, 0)
    assert.equal(ref.closer, api === 'webgpu' ? 42646 : 42801)
    assert.equal(ref.worse + ref.equal, 0)
    for (const name of ['initial', 'reverse', 'brake', 'finish'])
      assert.deepEqual(result.phases[name].treatment, result.phases[name].resolved)
    const peak = result.highlights.advance.worst
    assert(Math.abs(peak.treatment - peak.target) < 21)
    const different = b.changes.findIndex((v) => v.length > 0)
    const invalid = [...b.changes]
    invalid[different] = []
    assert.throws(() => replayFloorChanges(a, b.records, invalid, b.rgb))
    invalid[different] = [0, 11, 0, 2, 0, 10, 1, 4]
    assert.throws(() => replayFloorChanges(a, b.records, invalid, b.rgb))
    b.records.reprojected.data.rows[48].digest = '0'.repeat(64)
    assert.throws(() => inspectFloor(api, a, 'limited', b.records))
  })
}
