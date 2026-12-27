import assert from 'node:assert/strict'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { optionCosts, optionStats, checkOptionInterval } from './option-cost-check.mjs'

const read = (k) =>
  JSON.parse(
    gunzipSync(readFileSync('docs/features/graphics/v1/measurements/recovery/' + k + '.json.gz')),
  )

test('exclude only the six sky warmups and require both sides of the resize', () => {
  const times = Array.from({ length: 54 }, (_, i) => ({
    timing: { gpu: i < 6 ? 900 : i },
    idleMs: 1000,
  }))
  const { before, after, all } = optionStats(true, times)
  assert.deepEqual([before.gpu95, after.gpu95, all.gpu95, all.valid], [28, 52, 51, 48])
  times[6].timing.gpu = null
  times[30].timing.gpu = null
  assert.equal(optionStats(true, times).all.valid, 46)
  times[7].timing.gpu = null
  assert.throws(() => optionStats(true, times), /window/)
})

test('five stationary terrain submissions are distinct from the five cuts', () => {
  const times = Array.from({ length: 10 }, (_, i) => ({
    timing: { gpu: i % 2 ? i : 100 + i },
    idleMs: 110,
  }))
  const { cut, stable } = optionStats(false, times)
  assert.deepEqual([cut.gpu50, cut.gpu95, stable.gpu50, stable.gpu95], [104, 108, 5, 9])
  times[8].timing.gpu = null
  assert.throws(() => optionStats(false, times), /window/)
})

test('reject mismatched views, timestamps, extra readbacks, and the wrong measurement order', () => {
  const gpu = read('stoneCosts-webgpu')
  const gl = read('skyCosts-webgl2')
  const a = structuredClone(gpu[0].data.rows[0].intervals[0])
  checkOptionInterval('webgpu', false, 0, a)
  a.timing.passes.find((p) => p.label === 'terrain.draw').milliseconds += 1
  assert.throws(() => checkOptionInterval('webgpu', false, 0, a))
  const b = structuredClone(gl[0].data.rows[0].intervals[0])
  checkOptionInterval('webgl2', true, 0, b)
  b.timing.batches[0].labels[0] = 'scene.color read'
  assert.throws(() => checkOptionInterval('webgl2', true, 0, b))
  const last = gpu.at(-1).data.rows.at(-1)
  last.seen++
  assert.throws(() => optionCosts('webgpu', 'stoneCosts', gpu))
  assert.throws(() => optionCosts('webgl2', 'skyCosts', gl.reverse()))
})
