import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { inspectGates, inspectClock, inspectProbes } from './qualification.mjs'

const records = JSON.parse(
  gunzipSync(readFileSync('docs/features/graphics/v1/measurements/recovery/qualification.json.gz')),
)
test('two devices retain all channels, matching day frames and eight independent gate rounds', () => {
  const all = inspectGates(records)
  for (const { checkedChannels, identical, days } of Object.values(all)) {
    assert.equal(checkedChannels, 12608)
    assert.equal(identical, 130)
    assert.equal(Object.keys(days).length, 4)
    assert(Object.values(days).every((v) => v.valid === 120))
  }
})
test('a late sky pixel in the second view and a non-red field channel are observable', () => {
  for (const mutate of [
    (s) => {
      s.sky.data.values.frames[5].outputs[1].color.raw.values[1023] = 0
    },
    (s) => {
      s.field.data.values[1].pixels.raw.values[62] = 1
    },
  ]) {
    const copy = structuredClone({ sky: records.webgpu.sky, field: records.webgpu.field })
    mutate(copy)
    assert.throws(() => inspectProbes(copy), /RGBA/)
  }
})
test('the submitted query, complete fence order and wall must agree', () => {
  const r = records.webgl2['base-1'].data.rounds[1].sequence[5]
  for (const mutate of [
    (t) => {
      t.gpu /= 2
    },
    (t) => {
      t.batches.pop()
    },
    (t) => {
      t.batches[0].signalMs += r.idleMs
    },
    (t) => {
      t.submissions[0]++
    },
    (t) => {
      t.gpu = t.rawQueryMs = r.idleMs + 1
    },
  ]) {
    const copy = structuredClone(r.timing)
    mutate(copy)
    assert.throws(() => inspectClock(copy, r.idleMs, 37, 'webgl2'))
  }
})
