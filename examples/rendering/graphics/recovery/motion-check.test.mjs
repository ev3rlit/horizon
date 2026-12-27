import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { adaptive, auditMotion } from './motion-check.mjs'

const read = (api, variant = 'motion') =>
  JSON.parse(
    gunzipSync(
      readFileSync(
        'docs/features/graphics/v1/measurements/recovery/' + variant + '-' + api + '.json.gz',
      ),
    ),
  )
const records = read('webgpu')

for (const api of ['webgpu', 'webgl2']) {
  test(api + ' moving towards a pixel exposes an error not seen in the initial reveal gate', () => {
    const r = auditMotion(api, api === 'webgpu' ? records : read(api))
    assert.deepEqual(
      r.pressure.moves.map((m) => m.seq),
      [13, 25, 37],
    )
    assert.deepEqual(
      r.headroom.moves.map((m) => m.seq),
      [31, 61, 91],
    )
    assert.equal(r.pressure.missing + r.headroom.missing, 0)
    assert.deepEqual(r.patches.codes, [109, 191, 247, 36])
    assert.equal(r.shutter.moving, 120)
    for (const name of ['taa', 'up']) {
      const result = r.results[name]
      assert(result.registered && result.trailing && !result.front && !result.pass)
      assert.equal(r.edgeMetrics[name].covered.n, 5808)
      assert.equal(r.edgeMetrics[name].uncovered.n, 5832)
    }
  })
}
test('delayed tickets, changed history, lost motion or an extra scale switch cannot pass', () => {
  for (const corrupt of [
    (r) => (r[13].reads[0] = 0),
    (r) => (r[40].delayed.reason = 'hold'),
    (r) => (r[18].points.peak[0] = 1),
    (r) => (r[24].ticket.level = 3),
    (r) => r[9].timing.submissions[0]++,
  ]) {
    const copy = structuredClone(records.pressure)
    corrupt(copy.data.rows)
    assert.throws(() => adaptive(copy))
  }
})

for (const api of ['webgpu', 'webgl2']) {
  test(api + ' the second resolve preserves leading edges and all history digests', () => {
    const a = read(api)
    const b = read(api, 'trailing')
    const r = auditMotion(api, a, b)
    for (const k of ['taa', 'up']) {
      assert(r.results[k].pass)
      assert.deepEqual(r.edgeMetrics[k].covered, r.edgeMetrics[k + 'Fresh'].covered)
      assert(r.metrics[k + 'Fresh'].reveal.p95 < r.metrics[k].reveal.p95)
      assert.equal(r.results[k].rgb.same, k === 'taa' ? 137 : 124)
      assert.equal(r.results[k].rgb.result.still.max, 0)
      assert.equal(r.results[k].rgb.same + r.results[k].rgb.moving, 240)
    }
    assert.equal(r.shutter.moving, 120)
    assert.equal(r.pressure.missing + r.headroom.missing, 0)
    b.taaFresh.build.revision = a.taaFresh.build.revision
    assert.throws(() => auditMotion(api, a, b))
  })
}
