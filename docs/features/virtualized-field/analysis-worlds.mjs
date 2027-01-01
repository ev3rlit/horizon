// Run at repository root with node --import tsx. The gram ledger belongs to this fixture.
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as composition from 'everlight-engine/composition'
import * as execution from 'everlight-engine/execution'
import * as worlds from 'everlight-engine/worlds'
import { field } from 'everlight-engine/field'
import * as representation from '@everlight/rendering/representation'

function take(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const json = (state) => JSON.parse(JSON.stringify(state))
const unit = (id, hz, reads = {}) => ({
  kind: 'unit',
  id,
  work: id,
  clock: 'sim',
  when: composition.frequency(hz),
  reads,
})
const task = (writes, inputs = {}, outputs = {}) => ({
  executor: 'cpu',
  inputs,
  outputs,
  writes: [writes],
  effects: [],
})
function compile(children, work) {
  return take(
    execution.compileExecution(
      {
        version: 1,
        sources: {},
        maps: {},
        root: { kind: 'group', id: 'room', pause: 'inherit', inputs: {}, outputs: {}, children },
      },
      { contracts: { grain: 'event' }, work },
    ),
  )
}
function advance(world, seq, through) {
  return take(world.advance({ clock: 'sim', seq, through }))
}
function rates(hz) {
  const plan = compile(
    [
      unit('lift', 60),
      unit('settle', hz, { grains: { mode: 'windowOf', from: { child: 'lift', port: 'grain' } } }),
    ],
    { lift: task('sent', {}, { grain: 'grain' }), settle: task('received', { grains: 'grain' }) },
  )
  // One stamp denotes one gram in this controlled experiment. Stamp itself carries no kg.
  const open = (saved) =>
    take(
      worlds.openExecutionWorld(
        plan,
        {
          scope: { id: 'delta', generation: saved ? 2 : 1 },
          state: { sent: 0, batches: [] },
          schema: z.strictObject({ sent: z.int(), batches: z.array(z.array(z.int())) }),
          work: {
            lift: (s) => ({ state: { ...s, sent: s.sent + 1 }, outputs: ['grain'] }),
            settle: (s, j) => ({
              state: { ...s, batches: [...s.batches, j.reads.grains.map((e) => e.revision)] },
            }),
          },
        },
        saved,
      ),
    )
  const live = open()
  advance(live, 1, 50000)
  const half = live.read().state
  const copy = open(json(take(live.snapshot())))
  for (const w of [live, copy]) {
    advance(w, 2, 100000)
    assert.deepEqual(w.read().state.batches.flat(), [1, 2, 3, 4, 5, 6])
    assert.equal(w.read().state.sent, 6)
    assert.equal(w.read().state.batches.length, hz / 10)
  }
  const one = open()
  advance(one, 1, 100000)
  assert.deepEqual(one.read().state, copy.read().state)
  assert.deepEqual(live.read().state, copy.read().state)
  return { hz, outstandingAt50ms: half.sent - half.batches.flat().length, ...copy.read().state }
}

const plan = compile([unit('move', 20)], { move: task('sand') })
const start = { grams: [1000, 0, 0, 0], step: 0, seen: [] }
const schema = z
  .strictObject({
    grams: z.array(z.int().nonnegative()).length(4),
    step: z.int(),
    seen: z.array(z.string()),
  })
  .refine((s) => s.grams.reduce((a, b) => a + b) === 1000)
// Ground A, airborne A, airborne B, ground B. Redelivery has the same application id.
const events = [
  ['lift', 0, 1, 100],
  ['wind', 1, 2, 100],
  ['fall', 2, 3, 30],
  ['fall', 2, 3, 30],
]
function sand(id, saved, { dedup = true, broken = false } = {}) {
  return worlds.openExecutionWorld(
    plan,
    {
      scope: { id, generation: saved ? 2 : 1 },
      schema,
      state: start,
      work: {
        move: (s) => {
          const [key, from, to, amount] = events[s.step]
          const grams = [...s.grams],
            seen = [...s.seen]
          if (!dedup || !seen.includes(key)) {
            grams[from] -= amount
            if (!broken || key !== 'fall') grams[to] += amount
            seen.push(key)
          }
          return { state: { grams, step: s.step + 1, seen } }
        },
      },
    },
    saved,
  )
}
// Illustrative extinction only. 1 m³, 1 m²/kg, 1 m ray, airborne mass only.
function observe(w, n) {
  const before = json(take(w.snapshot()))
  const sigma = w.read().state.grams[2] / 1000
  const origin = [0, 0, 0]
  const f = field.scalar({
    space: 'room',
    unit: '1/m',
    origin,
    step: [1, 1, 1],
    size: [2, 2, 2],
    values: Array(8).fill(sigma),
  })
  const volume = representation.voxel.sample(f, { origin, size: [n, n, n], cellM: 1 / n }, 0)
  const t = representation.voxel.integrate(
    volume,
    { origin: [0, 0.5, 0.5], direction: [1, 0, 0] },
    1,
  ).transmission
  assert.ok(t !== null && Math.abs(t - Math.exp(-sigma)) < 1e-6)
  assert.deepEqual(json(take(w.snapshot())), before)
  return t
}
const a = take(sand('east')),
  b = take(sand('west'))
advance(a, 1, 100000)
assert.deepEqual(b.read().state, start)
const saved = json(take(a.snapshot()))
assert.deepEqual(saved.state.grams, [900, 0, 100, 0])
const other = sand('west', saved)
assert.equal(other.ok, false)
assert.equal(other.error.code, 'world.generation')
const restored = take(sand('east', saved))
const duplicate = take(sand('east', saved, { dedup: false }))
const fault = take(sand('east', saved, { broken: true }))
const observed = [observe(a, 1), observe(a, 4)]
advance(a, 2, 200000)
advance(restored, 2, 200000)
advance(b, 1, 200000)
for (const w of [a, b, restored]) {
  assert.deepEqual(w.read().state.grams, [900, 0, 70, 30])
  assert.deepEqual(w.read().state, a.read().state)
}
assert.deepEqual(saved.state.grams, [900, 0, 100, 0])
advance(duplicate, 2, 200000)
assert.deepEqual(duplicate.read().state.grams, [900, 0, 40, 60])
const failed = fault.advance({ clock: 'sim', seq: 2, through: 150000 })
assert.deepEqual(fault.read().state, saved.state)
const receipt = take(failed).notices[0].receipt
assert.equal(receipt.status, 'failed')
const reason = receipt.error.code
assert.equal(reason, 'schema.invalid')
console.log(
  JSON.stringify(
    {
      rates: [10, 20, 30, 60].map(rates),
      sand: {
        saved: saved.state,
        observed,
        final: a.read().state,
        duplicate: duplicate.read().state,
        wrongScope: other.error.code,
        failure: reason,
        afterFailure: fault.read().state,
      },
    },
    null,
    2,
  ),
)
