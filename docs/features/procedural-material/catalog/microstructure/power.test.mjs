import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localEnergy } from './calibrate.mjs'
import { rampMoments, powerOf, swatches, combination, matchPower } from './power.mjs'
import { closest } from './stationary.mjs'

test('a clipped asymmetric gradient has the predicted power on each independent scale', () => {
  const unit = Float32Array.from({ length: 16 * 16 * 3 * 2 }, (_, i) =>
    i % 3 === 0 ? Math.sin((i + 1) ** 2) * 0.8 : 0,
  )
  for (const fade of [0, 0.12, 0.5]) {
    const { forms } = rampMoments(unit, 16, fade)
    const shifts = [0.23, 0.03, 0.92]
    const observed = Float64Array.from({ length: unit.length / 3 }, (_, i) => {
      const v = 0.94 * unit[3 * i]
      return (fade ? Math.min(1, Math.abs(v) / fade) : 1) * (0.23 + v * (v > 0 ? 0.92 : 0.03))
    })
    const energy = localEnergy(observed, 16, 4)
    for (const [j, form] of forms.entries())
      assert.ok(Math.abs(powerOf(form, ...shifts) - energy[j]) < 1e-12)
  }
})

test('flat and disabled masks cannot manufacture energy', () => {
  const original = [0.05, 0.5, 0, 1]
  const signal = new Float32Array(3 * 16 * 16)
  for (const fade of [0, 0.125]) {
    const color = combination(original, rampMoments(signal, 16, fade))
    assert.deepEqual(color([0.3, 0.7, 0.8], 0), original)
    assert.deepEqual(color([0.3, 0.7, 0.8], 0.5), fade ? original : original.map((v) => v / 4))
  }
  assert.deepEqual(matchPower(original, original), { tv: 0, rms: 1 })
  assert.throws(() => matchPower(original, [0]))
})

test('the linear mean constraint respects the colour gamut near both extremes', () => {
  const goal = { mean: [0.01, 0.5, 0.99], slope: [1.1, 1, 1.24], rms: 0.17 }
  for (const weight of [0.23, 0.56, 1]) {
    const { ramp, distance } = swatches(goal, goal.mean, [0.8, -0.1, 0.1], weight, 0.9)
    assert.ok(distance < 0.00001)
    for (const c of [0, 1, 2])
      assert.ok(
        ramp[0][c] >= 0 && ramp[0][c] <= ramp[1][c] && ramp[1][c] <= ramp[2][c] && ramp[2][c] <= 1,
      )
  }
})

test('changing the footprint keeps the same octave gain and physical spacing', () => {
  const bank = [1, 2, 4, 8].flatMap((spacing) =>
    [0.2, 0.85].map((gain) => ({ filter: { spacing, gain } })),
  )
  const read = (ratio) => closest(bank, { spacing: 4, gain: 0.85 }, ratio).filter
  assert.deepEqual(read(8), { spacing: 4, gain: 0.85 })
  assert.deepEqual(read(16), { spacing: 2, gain: 0.85 })
  assert.deepEqual(read(3.9), { spacing: 8, gain: 0.85 })
  assert.throws(() => closest(bank, { spacing: 4, gain: 0.85 }, 0))
})
