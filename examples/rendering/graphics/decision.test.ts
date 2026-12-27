import assert from 'node:assert/strict'
import test from 'node:test'
import { decide } from './decision'

const sample = (median: number) => ({
  pass: true,
  gpu95: { min: median, max: median, median, values: Array(5).fill(median) },
})
const screen = { pass: true, light: true, stable: true, reveal: true, result: { pass: true } }
const order = { pass: true, idle50: 0.95, idle95: 1.1 }
const controls = { first: order, last: order }

test('a ten percent reduction requires both orders, a complete clock and every image check', () => {
  const base = sample(20),
    current = sample(18)
  assert.ok(decide(base, current, screen, controls).pass)
  assert.equal(decide(base, sample(18.000001), screen, controls).enough, false)
  for (const trial of [null, { pass: false, gpu95: null }, sample(NaN)]) {
    const result = decide(base, trial, screen, controls)
    assert.equal(result.reduction, null)
    assert.equal(result.enough, null)
    assert.equal(result.pass, false)
  }
  assert.equal(decide(base, current, screen, null).pass, false)
  for (const key of ['light', 'stable', 'reveal', 'pass'])
    assert.equal(decide(base, current, { ...screen, [key]: false }, controls).pass, false)
  assert.equal(decide(base, current, { ...screen, result: { pass: false } }, controls).pass, false)
  for (const key of ['first', 'last'])
    assert.equal(
      decide(base, current, screen, { ...controls, [key]: { ...order, pass: false } }).pass,
      false,
    )
})
