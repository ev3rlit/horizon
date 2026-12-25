import test from 'node:test'
import assert from 'node:assert/strict'
import { presentation } from '../../packages/engine/src/gameplay/index.js'

const rules = presentation.define({
  weights: { traces: 1, areas: 2 },
  start: 10,
  end: 100,
  layers: {
    actor: { priority: 100, minimum: 1 },
    block: { priority: 70, minimum: 0.5 },
    dust: { priority: 0, minimum: 0 },
  },
})

test('visual density is clamped, serializable, and independent of the adaptation toggle', () => {
  const frame = (traces: number, areas: number, on = true) =>
    presentation.evaluate(rules, { traces, areas }, on)
  assert.equal(frame(10, 0).density, 0)
  assert.equal(frame(5, 25).density, 0.5)
  assert.equal(frame(5, 25).intensity('dust'), 0.25)
  assert.equal(frame(1000, 0).intensity('actor'), 1)
  assert.equal(frame(1000, 0).intensity('block'), 0.5)
  assert.equal(frame(1000, 0).intensity('dust'), 0)
  assert.equal(frame(1000, 0, false).density, 1)
  assert.equal(frame(1000, 0, false).intensity('dust'), 1)
  assert.deepEqual(presentation.define(JSON.parse(JSON.stringify(rules))), rules)
})

test('a limited renderer takes priority order, preserving ties and input event order', () => {
  const frame = presentation.evaluate(rules, { traces: 2, areas: 3 })
  const cues = Object.freeze([
    { id: 1, layer: 'dust' },
    { id: 2, layer: 'block' },
    { id: 3, layer: 'block' },
    { id: 4, layer: 'actor' },
  ] as const)
  assert.deepEqual(
    frame.select(cues, (c) => c.layer, 2).map((c) => c.id),
    [4, 2],
  )
  assert.deepEqual(
    frame.select(cues, (c) => c.layer, 0),
    [],
  )
  assert.throws(() => frame.select(cues, (c) => c.layer, -1), RangeError)
})

test('invalid weights, limits and frame counters fail before drawing', () => {
  assert.throws(() => presentation.define({ ...rules, end: rules.start }), RangeError)
  assert.throws(() => presentation.define({ ...rules, weights: { dust: -1 } }), RangeError)
  assert.throws(
    () => presentation.define({ ...rules, layers: { dust: { priority: 1, minimum: 2 } } }),
    RangeError,
  )
  assert.throws(() => presentation.evaluate(rules, { traces: NaN, areas: 2 }), RangeError)
})
