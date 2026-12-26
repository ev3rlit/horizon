import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import {
  atmosphere,
  bilinearResolve,
  frame,
  lightingSlots,
  present,
  simpleToneMap,
  skyBackground,
  skyComposite,
  skySlots,
} from '../src/features'
import { compilePlan, render, type DocumentPart } from '../src/index'
import {
  allScattered,
  onceScattered,
  sunDirection,
  transmittance,
  viewDirection,
} from './atmosphere-reference'
import { land } from './gpu/atmosphere.experiments'

const plan = (...parts: readonly DocumentPart[]) =>
  compilePlan(
    render.define(
      'sky',
      frame(),
      lightingSlots(),
      skySlots(),
      land(0),
      bilinearResolve(),
      simpleToneMap(),
      present(),
      ...parts,
    ),
    createRecordingDevice().capabilities,
  )

describe('the reference of the atmosphere', () => {
  test('agrees with the depth of a column in closed form', () => {
    // Straight up, a density that falls exponentially adds up to its height, and the ozone layer to
    // its half width.
    const share = transmittance(0, 1)
    const depth = [5.802e-6, 1.3558e-5, 3.31e-5].map(
      (rayleigh, c) =>
        rayleigh * 8000 * (1 - Math.exp(-100 / 8)) +
        4.44e-6 * 1200 +
        [6.5e-7, 1.881e-6, 8.5e-8][c] * 15000,
    )
    share.forEach((value, c) => assert.ok(Math.abs(value - Math.exp(-depth[c])) < 1e-4))
  })
  test('adds light with every further scattering', () => {
    const [direction, sun] = [viewDirection(1, 1), sunDirection(0.7)]
    const once = onceScattered(1, direction, sun, 400)
    const all = allScattered(1, direction, sun, 3000)
    once.forEach((value, c) => assert.ok(all[c] > value && all[c] < 3 * value, `${value} ${all[c]}`))
    // Blue is scattered most often.
    assert.ok(all[2] / once[2] > all[0] / once[0])
  })
})

describe('atmosphere', () => {
  test('makes its tables once and the sky in parts', () => {
    const { cycles } = plan(atmosphere({ rate: 4, parts: 3 }), skyComposite())
    const sky = cycles.find((item) => item.id === 'atmosphere.sky')
    assert.deepEqual(sky?.update, { kind: 'frequency', hertz: 4 })
    assert.equal(sky?.parts, 3)
    assert.equal(sky?.interpolate, true)
    assert.equal(cycles.find((item) => item.id === 'atmosphere.air')?.update.kind, 'once')
  })
  test('works with either way to show the sky', () => {
    const passes = (part: DocumentPart) => plan(atmosphere(), part).passes.map((item) => item.pass.id)
    assert.ok(passes(skyComposite()).includes('atmosphere.aerial'))
    // The plain background shows no air in front of things, so the table is left out.
    assert.ok(!passes(skyBackground()).includes('atmosphere.aerial'))
  })
  test('rejects values outside of their range', () => {
    assert.throws(() => atmosphere({ thickness: -1 }))
    assert.throws(() => skySlots({ radius: 0 }))
  })
})
