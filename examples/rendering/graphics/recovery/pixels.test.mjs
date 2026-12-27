import assert from 'node:assert/strict'
import test from 'node:test'
import { maskAt, compareScreens } from './motion-check.mjs'
import { crossing } from './survey-check.mjs'
import { plane, rgb, srgb } from './pixels.mjs'

test('preserve the three reveal ages at identical coordinates, including the stop', () => {
  const ages = [[], [], []]
  for (let seq = 60; seq < 300; seq++) {
    const m = maskAt(seq)
    assert.equal(m.still.length > 0, seq < 120 || seq >= 240)
    for (const [index, slot, age] of m.reveals) {
      assert.equal(index % 320, slot % 320)
      assert.equal(Math.floor(index / 320), 54 + Math.floor(slot / 320) * 9)
      ages[age].push([seq - age, index])
    }
  }
  assert.deepEqual(ages[0], ages[1])
  assert.deepEqual(ages[0], ages[2])
  assert.equal(ages[0].length, 1944)
  assert.equal(ages[0].at(-1)[0], 239)
})
test('a single differing history rejects identical finished frames', () => {
  const blank = { screen: Buffer.alloc(320 * 180 * 3), history: ['one', 'two'] }
  const a = Array(240).fill(blank)
  const b = [...a]
  b[115] = { ...blank, history: ['one', 'changed'] }
  assert.throws(() => compareScreens(a, b), /changed stored image/)
})
test('use the surviving shell intersection in forward units even off axis', () => {
  const shell = [0, -0.05, 0]
  assert.deepEqual(crossing(0, 0, shell, 0.02).exit, true)
  assert.equal(crossing(0, 0, shell, 0.005).exit, false)
  assert.equal(crossing(0, 0, [0, -0.02, 0], 0.005), null)
  const angled = crossing(1, 0, [0.05, -0.05, 0], 0.015)
  assert(angled.exit)
  assert(Math.abs(angled.d - (0.05 + 0.015 / Math.SQRT2)) < 1e-10)
})
test('physical transfer, pixel plane dimensions, opacity and nonfinite inputs are checked', () => {
  const codes = [0.18, 1, 4].map((x) => Math.round(srgb((x * (1 + x / 25)) / (1 + x)) * 255))
  assert.deepEqual(codes, [109, 191, 247])
  const floats = Buffer.from(new Float32Array([1, 2, 3, 4]).buffer).toString('base64')
  const input = { floats, width: 1, height: 1, channels: 4 }
  assert.equal(plane(input, 1, 1, 4)[2], 3)
  assert.throws(() => plane(input, 2, 1, 4))
  const invalid = Buffer.from(new Float32Array([1, 2, 3, Infinity]).buffer).toString('base64')
  assert.throws(() => plane({ ...input, floats: invalid }, 1, 1, 4))
  assert.throws(() => rgb('AAAAAA==', 1, 1))
})
