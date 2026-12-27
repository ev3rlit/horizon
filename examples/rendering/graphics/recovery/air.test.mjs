import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { halfIndex } from './pixels.mjs'
import { inspect } from './probes.mjs'

test('binary16 neighbours include zero, subnormals and exponent boundaries', () => {
  for (const [a, b] of [
    [0, 2 ** -24],
    [2 ** -14 - 2 ** -24, 2 ** -14],
    [1 - 2 ** -11, 1],
    [1079, 1080],
    [65472, 65504],
  ])
    assert.equal(halfIndex(b) - halfIndex(a), 1)
  for (const n of [-1, 0.1, 2 ** -25, 65536, Infinity, NaN]) assert.throws(() => halfIndex(n))
})

for (const api of ['webgpu', 'webgl2'])
  test(api + ' aerial checkpoints preserve the final framebuffer and shadow history', () => {
    const records = JSON.parse(
      gunzipSync(
        readFileSync('docs/features/graphics/v1/measurements/recovery/air-' + api + '.json.gz'),
      ),
    )
    const v = inspect(api, 'air', records)
    assert.equal(v.blend, 27)
    assert.equal(v.states, 6)
    assert.equal(v.stats.volume.samples, 32 ** 3 * 4 * 6)
    assert.deepEqual(v.rounding.channels, api === 'webgpu' ? [9, 7, 11, 0] : [0, 0, 0, 0])
    assert.equal(v.rounding.maxSteps, api === 'webgpu' ? 1 : 0)
    for (const name of ['scene.resolved', 'display.color', 'lighting.shadow']) {
      assert.equal(v.stats[name].samples, 160 * 90 * 4 * 6)
      assert.equal(v.stats[name].different, 0)
    }
    records.airPrefix.data.rows[0].shadowReads.pop()
    assert.throws(() => inspect(api, 'air', records))
  })
