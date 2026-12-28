import test from 'node:test'
import assert from 'node:assert/strict'
import { calibration, judge, profile } from './gloss'

const setup = {
  calibration: 'a'.repeat(64),
  illumination: 'b'.repeat(64),
  mask: 'c'.repeat(64),
  display: 'd'.repeat(64),
  validPixels: 1000,
  mmPerPixel: 0.1,
}
const reading = {
  angle: 15 as const,
  source: 'e'.repeat(64),
  linear: [1, 1, 1, 2, 4, 5, 4, 2, 1, 1, 1],
  card: 2,
  sensorClipped: false as const,
  anyChannel255: 2,
}
const measurements = (n: number, start: number) =>
  [15, 45, 75].flatMap((angle) =>
    Array.from({ length: n }, (_, i) => ({
      ...reading,
      angle,
      source: (start + angle + i).toString(16).padStart(64, '0'),
    })),
  )
const reference = { setup, readings: measurements(3, 0) }
const trial = { setup, api: 'webgpu', build: '3'.repeat(40), readings: measurements(1, 100) }

test('The strip width is interpolated at half prominence, distinct from output channel clipping', () => {
  assert.deepEqual(profile(reading, setup.validPixels), { widthPx: 3, height: 2, clipped: 0.002 })
  const expected = calibration(reference).windows[1]
  assert.deepEqual(expected.widthPx, [2, 4])
  assert.deepEqual(expected.height, [1.9, 2.1])
  const report = judge(reference, trial)
  assert.ok(report.pass)
  const changed = structuredClone(trial)
  changed.readings[0].anyChannel255 = 7
  changed.readings[1].anyChannel255 = 8
  changed.readings[2].card = 3
  const result = judge(reference, changed)
  assert.ok(!result.pass)
  assert.deepEqual(
    result.observations.map((o) => o.missed),
    [[], ['clipped'], ['height']],
  )
})
test('Clipped RAW, missing lobes, multiple lobes and incomplete masks do not qualify', () => {
  for (const linear of [
    Array(10).fill(2),
    [1, 1, 1, 1, 2, 3, 4, 5, 6, 7],
    [1, 1, 1, 5, 1, 1, 5, 1, 1, 1],
    [1, 1, 1, 2, Infinity, 3, 1, 1, 1, 1],
  ])
    assert.throws(() => profile({ ...reading, linear }, 100))
  assert.throws(() => profile({ ...reading, sensorClipped: true } as unknown as typeof reading, 100))
  assert.throws(() => profile(reading, 1))
})
test('The same independent originals cannot serve as trials or cover missing angles', () => {
  assert.throws(() => calibration({ ...reference, readings: Array(9).fill(reading) }))
  assert.throws(() =>
    calibration({ ...reference, readings: reference.readings.map((r) => ({ ...r, angle: 15 })) }),
  )
  assert.throws(() => judge(reference, { ...trial, readings: measurements(1, 0) }))
  assert.throws(() => judge(reference, { ...trial, setup: { ...setup, mmPerPixel: 1 } }))
  assert.throws(() => judge(reference, { ...trial, setup: { ...setup, display: 'f'.repeat(64) } }))
})
