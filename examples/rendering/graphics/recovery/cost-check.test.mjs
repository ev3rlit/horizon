import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { checkFrame, costs, measured } from './cost-check.mjs'
const open = (key) =>
  JSON.parse(
    gunzipSync(readFileSync('docs/features/graphics/v1/measurements/recovery/' + key + '.json.gz')),
  )
for (const api of ['webgpu', 'webgl2']) {
  test('floor cost, captures and order controls agree on ' + api, () => {
    const log = open('timing-' + api)
    const result = costs(api, log)
    assert.deepEqual(
      result.series.map((v) => v.gpu95.values.length),
      [5, 5],
    )
    assert.equal(result.orders.length, 2)
    assert(result.series.every((v) => v.valid >= 570 && v.valid <= 600))
    const [a, b, ...rest] = log
    assert.throws(() => costs(api, [b, a, ...rest]))
    assert.throws(() => costs(api, log.slice(0, 10)))
  })
  test('reject a bad interval, duplicated light or changed view on ' + api, () => {
    const a = open('timing-' + api)[0].data.rows
    const r = open('approach-' + api).records.reprojected.data.rows[82]
    checkFrame(a[82], api, r)
    for (const mutate of [
      (v) => v.timing.submissions[0]++,
      (v) => v.reads[0].revision++,
      (v) => v.cycles.pop(),
      (v) => v.z++,
      (v) => v.timing.gpu++,
      (v) => {
        v.rgb = 'readback'
      },
      (v) => {
        if (api === 'webgpu') v.timing.passes.at(-1).end += 0.01
        else v.timing.batches.at(-1).labels.pop()
      },
    ]) {
      const changed = structuredClone(a[82])
      mutate(changed)
      assert.throws(() => checkFrame(changed, api, r))
    }
    const sample = structuredClone(a)
    for (let i = 72; i <= 74; i++) sample[i].timing.gpu = null
    assert.throws(() => measured(sample, true))
    sample[75].timing.gpu = null
    assert.throws(() => measured(sample, false))
  })
}
