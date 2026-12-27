import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCar } from './car.js'
import { compareMasks } from './compare.js'
import { residuals, station } from './residuals.js'

test('A maps the same detector pixel into signed vehicle coordinates on each drawing', () => {
  // 100 px right, 50 px above centre. At the fixed scale these are +132 and +66 mm.
  assert.deepEqual(station('side', 2020, 1030), [-132, 761])
  assert.deepEqual(station('plan', 2020, 1030), [-132, -66])
  assert.deepEqual(station('front', 2020, 1030), [761, 132])
  assert.deepEqual(station('rear', 2020, 1030), [761, -132])
})

test('A regional diagnostics preserve the original comparison and account for every sample in both directions', () => {
  const car = buildCar()
  const width = 50
  const { summary, bands } = residuals(car, width)
  assert.deepEqual(summary, compareMasks(car))
  for (const axis of ['side', 'plan', 'front', 'rear'] as const) {
    const rows = bands.filter((b) => b.axis === axis)
    assert.deepEqual(
      new Set(rows.map((b) => b.region)),
      new Set(axis === 'side' ? ['lower', 'upper'] : ['left', 'right']),
    )
    for (const source of ['actual', 'required'] as const) {
      const expected = summary[axis][source]
      let samples = 0,
        max = -1
      const worst = station(axis, ...expected.worst)
      for (const row of rows) {
        const peak = row[source]
        if (!peak) continue
        const [along, across] = peak.at
        assert.ok(along >= row.start && along < row.start + width)
        assert.equal(
          row.region,
          axis === 'side' ? (across < 750 ? 'lower' : 'upper') : across < 0 ? 'left' : 'right',
        )
        samples += peak.samples
        max = Math.max(max, peak.max)
      }
      assert.equal(samples, expected.samples)
      assert.equal(max, expected.max)
      assert.ok(
        rows.some((row) => {
          const peak = row[source]
          return peak?.max === max && peak.at[0] === worst[0] && peak.at[1] === worst[1]
        }),
      )
    }
  }
})

test('A rejects invalid band widths and cannot profile an opened body as the baseline', () => {
  const car = buildCar({ door: 15 })
  for (const step of [0, -1, 1.5, Infinity, NaN]) {
    assert.throws(() => residuals(car, step), /positive integer/)
  }
  assert.throws(() => residuals(car), /Closed baseline/)
})
