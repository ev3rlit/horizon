import { test } from 'node:test'
import assert from 'node:assert/strict'
import { combine } from './combine.mjs'

test('a pigment donor cannot transfer its own pore scale or a dormant fade', () => {
  const ink = Object.freeze({
    lumaDetail: 0.42,
    lumaSizeM: 0.001,
    lumaGain: 0.55,
    pigment: [
      [0, 0, 0],
      [0.1, 0.2, 0.3],
      [0.8, 0.9, 1],
    ],
    reliefGain: 1,
    datumM: 0,
    normalDepthM: 0,
    normalSizeM: 0.009,
    normalGain: 0.11,
  })
  const shape = Object.freeze({
    lumaDetail: 0,
    lumaSizeM: 3,
    lumaGain: 0.13,
    fade: 0.2,
    pigment: [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ],
    normalSizeM: 0.004,
    normalGain: 0.36,
    normalDepthM: 0.0002,
    reliefGain: 0.67,
    datumM: -0.0001,
    foundation: { sizeM: 0.08, amplitudeM: 0.003, gain: 0.46 },
    smoothZone: true,
  })
  const result = combine(ink, shape)
  assert.equal(result.lumaDetail, ink.lumaDetail)
  assert.equal(result.pigment, ink.pigment)
  assert.equal(result.normalSizeM, shape.normalSizeM)
  assert.equal(result.normalDepthM, shape.normalDepthM)
  assert.equal(result.foundation, shape.foundation)
  assert.ok(!Object.hasOwn(result, 'fade'))
  assert.equal(combine({ ...ink, fade: 0.23 }, shape).fade, 0.23)
  assert.throws(() => combine({ ...ink, datumM: 0.01 }, shape))
  assert.throws(() => combine({ ...ink, region: {} }, shape))
  assert.throws(() => combine(ink, { ...shape, registration: {} }))
  assert.throws(() => combine(ink, { ...shape, lumaDetail: 0.1 }))
})
