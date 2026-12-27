import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import test from 'node:test'
import { inspect } from './probes.mjs'
import { orderComparison } from './survey-check.mjs'

for (const api of ['webgpu', 'webgl2'])
  test(api + ' near clipping, translated slopes and mesh contacts survive a round trip', () => {
    const inputs = JSON.parse(
      gunzipSync(
        readFileSync('docs/features/graphics/v1/measurements/recovery/survey-' + api + '.json.gz'),
      ),
    )
    const { metrics, hybrid, order } = inspect(api, 'survey', inputs)
    assert.equal(
      metrics.reduce((n, v) => n + v.points, 0),
      279345,
    )
    assert.equal(
      metrics.reduce((n, v) => n + v.steep, 0),
      91845,
    )
    assert.equal(
      metrics.reduce((n, v) => n + v.gravel.n, 0),
      343,
    )
    for (const p of metrics) {
      assert(p.height.max < 0.000086)
      assert(p.gravel.contact.max < 0.00044)
    }
    for (const k of ['albedoChange', 'roughnessChange']) assert.equal(metrics[4][k].max, 0)
    assert.equal(
      Object.values(hybrid).reduce((n, v) => n + v.n, 0),
      57600,
    )
    assert.equal(hybrid.exit.n, 11425)
    assert.equal(hybrid.entry.n, 10274)
    for (const r of Object.values(hybrid)) assert(r.maxRatioError === 0 && r.max < 0.001)
    assert.equal(order.exact, api === 'webgl2')
    if (!order.exact) {
      assert.deepEqual(Object.keys(order.differences), ['gbuffer.normal', 'scene.color'])
      assert.deepEqual(order.differences['gbuffer.normal'].channels, [0, 0, 9, 0])
      assert.deepEqual(order.differences['scene.color'].channels, [2, 0, 3, 0])
    }
  })

test('even a single channel in one pixel blocks the exact order verdict', () => {
  const make = () => ({ p: Array.from({ length: 7 }, (_, i) => new Float32Array(i ? 4 : 1)) })
  for (const index of [0, 1, 2, 3, 4, 5, 6]) {
    const v = make()
    v.p[index][0] = 2 ** -21
    assert.equal(orderComparison(make(), v).exact, false)
  }
})

for (const api of ['webgpu', 'webgl2'])
  test(
    api + ' projected sampling fixes the order comparison with at most one display code of change',
    () => {
      const inputs = JSON.parse(
        gunzipSync(
          readFileSync('docs/features/graphics/v1/measurements/recovery/projected-' + api + '.json.gz'),
        ),
      )
      const { order, filter } = inspect(api, 'projected', inputs)
      assert.deepEqual(order, { exact: true, differences: {} })
      assert(filter.pass)
      assert.equal(filter.rows.length, 13)
      assert(filter.rows.every((r) => r.roughness > 0 && r.peak <= 1 && r.mean < 0.00246 && r.p99 === 0))
    },
  )
