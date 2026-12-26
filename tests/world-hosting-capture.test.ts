import assert from 'node:assert/strict'
import test from 'node:test'
import {
  at,
  component,
  emit,
  entity,
  event,
  fail,
  game,
  increment,
  ref,
  seconds,
  sequence,
  when,
} from '../packages/engine/src/composition'
import { clock, random, runtime, world } from '../packages/engine/src/public'
import { compileWorlds } from '../packages/engine/src/worlds'
import { captureWorld } from '../packages/engine/src/worlds/capture'

const starts = ref('Gate', 'starts')
const score = ref('Gate', 'score')
const fields = [score, starts]
const gate = game(
  entity(
    'Gate',
    component('starts', 0),
    component('score', 0),
    when(at(seconds(0)), increment('starts', 1)),
    when(event('earn'), increment('score', 3)),
  ),
)
const verify = () => {}
function open(source: 'manual' | 'virtual' = 'manual', rules = gate) {
  const host = compileWorlds({
    version: 1,
    definitions: [{ id: 'Arena', game: rules, clock: { source, hz: 10 } }],
  }).create()
  const handle = host.instantiate('Arena', 'race', 71)
  return { host, handle }
}

test('H0-A: capture borrows a started generation and is independent of live input and clock changes', () => {
  const { host, handle } = open()
  try {
    const attach = () => captureWorld(host, handle, fields, verify)
    assert.throws(attach, /world.transition/)
    host.start(handle)
    const capture = attach()
    const initial = capture.read()
    assert.deepEqual(initial, { steps: 0, positionUs: 0, halted: false, values: [0, 1] })
    assert.ok(Object.isFrozen(initial) && Object.isFrozen(initial.values))
    host.post(handle, 'earn')
    const saved = host.snapshot(handle)
    for (let i = 0; i < 10; i++) assert.equal(capture.read(), initial)
    assert.deepEqual(host.snapshot(handle), saved)
    host.step(handle, 3)
    assert.deepEqual(capture.read(), { steps: 3, positionUs: 300000, halted: false, values: [3, 1] })
    assert.deepEqual(initial.values, [0, 1])
    capture.close()
    assert.throws(capture.read, /world.closed/)
    host.pause(handle)
    const next = attach()
    capture.close()
    assert.equal(next.read().steps, 3)
    host.step(handle)
    assert.equal(next.read().steps, 4)
  } finally {
    host.close()
  }
})

test('H0-D: a budgeted advance uses the last completion time, not the full frame credit', () => {
  const { host, handle } = open('virtual')
  try {
    host.start(handle)
    host.advance(0.3, 'virtual', { maxSteps: 1 })
    const capture = captureWorld(host, handle, fields, verify)
    assert.equal(host.inspect(handle).elapsed, 300000)
    assert.equal(capture.read().positionUs, 100000)
    host.advance(0)
    assert.equal(capture.read().positionUs, 300000)
    assert.equal(capture.read().steps, 3)
  } finally {
    host.close()
  }
})

test('H0-C: failed verification, predictions and forged handles leave no capture registration', () => {
  const { host, handle } = open()
  try {
    host.start(handle)
    const other = host.fork(host.snapshot(handle), 'prediction')
    assert.throws(() => captureWorld(host, other, fields, verify), /world.isolated/)
    assert.throws(() => captureWorld(host, { ...handle }, fields, verify), /world.stale/)
    assert.throws(
      () =>
        captureWorld(host, handle, fields, () => {
          throw Error('wrong game')
        }),
      /wrong game/,
    )
    assert.throws(() => captureWorld(host, handle, [ref('Gate', 'missing')], verify))
    const active = captureWorld(host, handle, fields, (definition, custom) => {
      assert.equal(definition.spec.id, 'Arena')
      assert.equal(definition.spec.clock.hz, 10)
      assert.equal(custom, false)
    })
    assert.throws(() => captureWorld(host, handle, fields, verify), /world.owner/)
    host.step(handle)
    assert.equal(active.read().steps, 1)
  } finally {
    host.close()
  }
})

for (const source of ['manual', 'virtual'] as const) {
  for (const completed of [0, 1]) {
    test(`H0-D: ${source} preserves ${completed} committed steps when the next step fails`, () => {
      const failing = game(
        entity(
          'Gate',
          component('score', 0),
          when(at(seconds(0.01)), sequence(increment('score', 1), emit('point', 1))),
          when(at(seconds(0.11)), sequence(increment('score', 1), emit('point', 1))),
          when(at(seconds(completed ? 0.12 : 0.02)), fail('gate.jam')),
        ),
      )
      const { host, handle } = open(source, failing)
      try {
        host.start(handle)
        const capture = captureWorld(host, handle, [score], verify)
        const during: string[] = []
        host.subscribe(handle, () => {
          try {
            capture.read()
          } catch (err) {
            during.push((err as Error).message)
          }
        })
        if (source === 'manual') assert.throws(() => host.step(handle, 2), /gate.jam/)
        else assert.equal(host.advance(0.2)[0].code, 'gate.jam')
        assert.deepEqual(during, Array(completed + 1).fill('world.busy'))
        assert.equal(host.read(handle, score), completed + 1)
        assert.deepEqual(capture.read(), {
          steps: completed,
          positionUs: completed * 100000,
          values: [completed],
          halted: true,
        })
        assert.throws(() => captureWorld(host, handle, [score], verify), /world.transition/)
      } finally {
        host.close()
      }
    })
  }
}

test('H0-A: failed replacement retains the capture, successful installation revokes it once', () => {
  const { host, handle } = open()
  try {
    host.start(handle)
    let invalidated = 0
    const capture = captureWorld(host, handle, fields, verify, () => invalidated++)
    const saved = host.snapshot(handle)
    assert.throws(() => host.restore({ ...saved, version: 2 }, 'race', handle))
    assert.equal(invalidated, 0)
    host.step(handle)
    assert.equal(capture.read().steps, 1)
    const restored = host.restore(saved, 'race', handle)
    assert.throws(capture.read, /world.stale/)
    assert.equal(invalidated, 1)
    const next = captureWorld(host, restored, fields, verify, () => invalidated++)
    capture.close()
    assert.equal(next.read().steps, 0)
    const reset = host.reset(restored)
    assert.throws(next.read, /world.stale/)
    assert.equal(invalidated, 2)
    assert.throws(() => captureWorld(host, reset, fields, verify), /world.transition/)
    host.start(reset)
    const final = captureWorld(host, reset, fields, verify, () => invalidated++)
    final.close()
    host.dispose(reset)
    assert.equal(invalidated, 2)
  } finally {
    host.close()
  }
})

test('H0-C: a declaration clock change revokes a capture only after successful reconciliation', () => {
  const session = runtime.run(
    runtime.from(
      { version: 1, definitions: [{ id: 'Arena', game: gate }] },
      world.instance('race', 'Arena', clock.fixed(10, 'manual'), random.seed(71)),
    ),
  )
  try {
    const host = runtime.host(session)
    const handle = host.list()[0]
    const target = world.ref('race')
    const capture = captureWorld(host, handle, fields, verify)
    host.step(handle)
    assert.throws(() => runtime.apply(session, world.configure(target, clock.fixed(10, 'virtual'))))
    runtime.apply(session, world.configure(target, world.paused()))
    assert.equal(capture.read().steps, 1)
    runtime.apply(session, world.configure(target, clock.fixed(20, 'manual')))
    assert.throws(capture.read, /world.stale/)
    const next = captureWorld(host, handle, fields, verify)
    host.step(handle)
    assert.equal(next.read().positionUs, 150000)
  } finally {
    runtime.close(session)
  }
})

for (const end of ['stop', 'dispose', 'close'] as const) {
  test(`H0-A: ${end} revokes the capture even if cleanup throws`, () => {
    const { host, handle } = open()
    try {
      host.start(handle)
      let calls = 0
      const capture = captureWorld(host, handle, fields, verify, () => {
        calls++
        throw Error('cleanup failed')
      })
      if (end === 'close') host.close()
      else host[end](handle)
      assert.throws(capture.read, /world.stale/)
      capture.close()
      assert.equal(calls, 1)
      assert.deepEqual(
        host.diagnostics().map((error) => error.code),
        ['world.observer'],
      )
    } finally {
      host.close()
    }
  })
}
