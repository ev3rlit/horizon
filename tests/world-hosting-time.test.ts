import assert from 'node:assert/strict'
import test from 'node:test'
import { at, entity, fail, game, seconds, when } from '../packages/engine/src/composition'
import { createTime, type TimeSample } from '../packages/engine/src/hosting/time'
import type { Result } from '../packages/engine/src/result'
import { compileWorlds } from '../packages/engine/src/worlds'
import {
  bindWorldInputs,
  captureWorld,
  type WorldBatchHooks,
} from '../packages/engine/src/worlds/capture'
import { cash, counter } from './network-counter'

function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function reject(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail('Expected rejection ' + code)
  assert.equal(result.error.code, code)
}

function shops(source: TimeSample['source'] = 'virtual', hz = 120) {
  const live = compileWorlds({
    version: 1,
    definitions: [{ id: 'Shop', game: counter().game, clock: { source, hz }, capacity: 4 }],
  }).create()
  const handles = ['A', 'B'].map((id) => live.instantiate('Shop', id, 71))
  const now = { us: 700 }
  const rooms = handles.map((handle) => {
    live.start(handle)
    const snapshot = captureWorld(live, handle, [cash], () => {})
    const cuts: { step: number; inputUs: number; values: readonly number[]; before: number }[] = []
    const commits: { step: number; values: unknown[] }[] = []
    let retained: Parameters<WorldBatchHooks<number>['batch']>[1] | undefined
    const inbox = bindWorldInputs<unknown, number>(live, handle, {
      source,
      batch(values, port, inputUs, step) {
        retained = port
        cuts.push({ step, inputUs, values, before: port.read(cash) })
        for (const value of values) take(port.trySend('purchaseItem', value, 'Counter'))
      },
      commit(point, outputs) {
        commits.push({ step: point.steps, values: outputs.map((m) => m.output.value) })
      },
      fail: () => assert.fail('unexpected game failure'),
    })
    return { handle, cuts, commits, snapshot, inbox, retained: () => retained }
  })
  const time = createTime(live, handles, source, () => now.us)
  const sample = (seq: number, us: number) => ({ seq, atUs: us + 700, source })
  return { live, rooms, time, now, sample }
}

test('H2-A · one scheduler sample closes every room and preserves future reservations in the same inbox', () => {
  const { live, rooms, time, sample, now } = shops()
  try {
    const [a, b] = rooms
    const observers: unknown[] = []
    live.subscribe(a.handle, () => {
      const r = time.sample(sample(1, 100000))
      observers.push(r.ok ? 're-entered' : r.error.code)
    })
    for (const room of rooms) room.inbox.enqueue(2, time.stamp(room.handle.id).step)
    now.us += 8332
    const delayed = time.stamp('A')
    const original = take(time.sample(sample(1, 100000), { maxSteps: 2 }))
    assert.deepEqual(
      original.rooms.map((r) => [r.elapsedUs, r.steps, r.positionUs]),
      [
        [100000, 1, 8333],
        [100000, 1, 8333],
      ],
    )
    assert.equal(take(time.sample(sample(1, 100000))), original)
    assert.throws(() => time.check('A', delayed.step), /hosting.lateInput/)
    assert.deepEqual(time.stamp('A'), { step: 13, receivedUs: 100000 })
    for (const room of rooms) room.inbox.enqueue(1, time.stamp(room.handle.id).step)
    assert.deepEqual(
      take(time.drain()).rooms.map((x) => x.steps),
      [12, 12],
    )
    assert.equal(take(time.sample(sample(1, 100000))), original)
    assert.equal(take(time.inspect()).rooms[0].steps, 12)
    assert.equal(live.inspect(a.handle).pending, 1)
    assert.deepEqual(b.snapshot.read().values, [12])
    take(time.sample(sample(2, 108333)))
    assert.deepEqual(a.cuts, b.cuts)
    assert.deepEqual(
      a.cuts,
      Array.from({ length: 13 }, (_, i) => ({
        step: i + 1,
        inputUs: Math.round((i * 1e6) / 120),
        values: i === 0 ? [2] : i === 12 ? [1] : [],
        before: i === 0 ? 20 : 12,
      })),
    )
    assert.deepEqual(
      a.commits.filter((c) => c.values.length),
      [
        { step: 1, values: [2] },
        { step: 13, values: [1] },
      ],
    )
    assert.deepEqual(observers, ['hosting.busy', 'hosting.busy'])
    assert.deepEqual(a.snapshot.read().values, [8])
    assert.throws(() => a.retained()!.read(cash), /world.stale/)
  } finally {
    live.close()
  }
})

test('H2-A · pause changes at the end of a sample, skipping only that room and retaining its old debt', () => {
  const { live, rooms, time, sample, now } = shops('realtime')
  try {
    const [a] = rooms
    now.us += 8333
    assert.equal(time.stamp('A').step, 2)
    a.inbox.enqueue(2, 2)
    const start = { ...sample(1, 100000), pause: ['A'] }
    take(time.sample(start, { maxSteps: 2 }))
    assert.throws(() => time.stamp('A'), /hosting.paused/)
    assert.throws(() => time.check('A', 2), /hosting.paused/)
    assert.throws(() => live.step(a.handle), /world.unsupported/)
    assert.equal(take(time.sample(start)).rooms[0].steps, 1)
    const resumed = take(time.sample({ ...sample(2, 200000), resume: ['A'] }))
    assert.deepEqual(
      resumed.rooms.map((r) => [r.steps, r.elapsedUs]),
      [
        [1, 100000],
        [24, 200000],
      ],
    )
    now.us = 200700 + 8333
    assert.deepEqual(time.stamp('A'), { step: 14, receivedUs: 108333 })
    assert.deepEqual(
      take(time.drain()).rooms.map((r) => r.steps),
      [12, 24],
    )
    assert.deepEqual(a.cuts[1].values, [2])
    assert.deepEqual(a.snapshot.read().values, [12])
    live.dispose(a.handle)
    time.release('A')
    assert.deepEqual(
      take(time.sample(sample(3, 300000))).rooms.map((r) => [r.roomId, r.steps]),
      [['B', 36]],
    )
  } finally {
    live.close()
  }
})

test('H2-A · every rejected sample leaves clocks, sequence and pending inputs untouched', () => {
  const { live, time, sample, rooms } = shops()
  try {
    const before = take(time.inspect())
    const first = sample(1, 100000)
    assert.throws(() => createTime(live, live.list(), 'virtual', () => 0), /hosting.owner/)
    reject(time.sample({ ...first, source: 'realtime' }), 'hosting.driver')
    reject(time.sample({ ...first, pause: ['A', 'missing'] }), 'hosting.owner')
    reject(time.sample({ ...first, pause: ['A', 'A'] }), 'hosting.conflict')
    reject(time.sample({ ...first, pause: ['A'], resume: ['A'] }), 'hosting.conflict')
    reject(time.sample({ ...first, resume: ['B'] }), 'hosting.paused')
    reject(time.sample({ ...first, atUs: 699 }), 'hosting.time')
    reject(time.sample({ ...first, seq: 2 }), 'hosting.order')
    reject(time.sample(first, { maxSteps: -1 }), 'schema.invalid')
    assert.deepEqual(take(time.inspect()), before)
    const firstReply = take(time.sample(first, { maxSteps: 0 }))
    assert.throws(() => time.check('A', 12), /hosting.lateInput/)
    assert.equal(rooms[0].cuts.length, 0)
    reject(time.sample({ ...first, atUs: 100701 }), 'hosting.conflict')
    reject(time.sample({ ...first, pause: ['A'] }), 'hosting.conflict')
    assert.equal(take(time.sample(first)), firstReply)
    take(time.sample(sample(2, 100000)))
    reject(time.sample(first), 'hosting.expired')
    assert.equal(rooms[0].cuts.length, 12)
  } finally {
    live.close()
  }
})

test('H2-A · admission follows rounded microsecond boundaries for different fixed rates', () => {
  for (const hz of [1, 59, 120, 1001, 600000, 1000000]) {
    const { live, time, now } = shops('virtual', hz)
    try {
      for (const us of [
        0, 8332, 8333, 99999, 100000, 241667, 249999, 250000, 999999, 1000000, 98765432123,
      ]) {
        now.us = 700 + us
        const expected = 1 + Number(((2n * BigInt(us) + 1n) * BigInt(hz) - 1n) / 2000000n)
        assert.deepEqual(time.stamp('A'), { step: expected, receivedUs: us })
      }
    } finally {
      live.close()
    }
  }
})

test('H2-A · scheduled slots compact in place, account for ordinary mail and close after trusted events', () => {
  const { live, time, rooms, sample } = shops()
  try {
    const a = rooms[0]
    assert.deepEqual(a.inbox.enqueue(1, 4), { step: 4, order: 1 })
    a.inbox.enqueue(1, 1)
    a.inbox.enqueue(1, 3)
    live.post(a.handle, 'purchaseItem', 1)
    assert.equal(a.inbox.check().remaining, 0)
    assert.throws(() => a.inbox.enqueue(1, 1), /world.capacity/)
    take(time.sample(sample(1, 8333)))
    assert.deepEqual(a.inbox.check(), { step: 2, remaining: 2 })
    assert.throws(() => a.inbox.enqueue(1, 1), /world.time/)
    assert.deepEqual(a.inbox.enqueue(1, 2), { step: 2, order: 4 })
    take(time.sample(sample(2, 33333)))
    assert.deepEqual(
      a.cuts.map((c) => [c.step, c.before, c.values]),
      [
        [1, 16, [1]],
        [2, 12, [1]],
        [3, 8, [1]],
        [4, 4, [1]],
      ],
    )
    assert.deepEqual(a.snapshot.read().values, [0])
    assert.equal(a.inbox.check().remaining, 4)
  } finally {
    live.close()
  }
})

test('H2-E · failure retains the first failed boundary and never blocks another room', () => {
  const live = compileWorlds({
    version: 1,
    definitions: [
      {
        id: 'Broken',
        game: game(entity('Timer', when(at(seconds(0.012)), fail('timer.failure')))),
        clock: { hz: 120 },
      },
      { id: 'Healthy', game: counter().game, clock: { hz: 120 } },
    ],
  }).create()
  try {
    const worlds = [live.instantiate('Broken', 'A'), live.instantiate('Healthy', 'B')]
    for (const w of worlds) live.start(w)
    const time = createTime(live, worlds, 'virtual', () => 0)
    const first = take(time.sample({ source: 'virtual', seq: 1, atUs: 100000, pause: ['A'] }))
    assert.deepEqual(
      first.failures.map((x) => x.code),
      ['timer.failure'],
    )
    assert.deepEqual(
      first.rooms.map((r) => [r.steps, r.positionUs, r.failedAtUs]),
      [
        [1, 8333, 16667],
        [12, 100000, undefined],
      ],
    )
    const next = take(time.sample({ source: 'virtual', seq: 2, atUs: 200000 }))
    assert.deepEqual(
      next.rooms.map((r) => r.steps),
      [1, 24],
    )
    assert.equal(next.rooms[0].failure?.code, 'timer.failure')
    assert.throws(() => time.stamp('A'), /hosting.halted/)
  } finally {
    live.close()
  }
})
