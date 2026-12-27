import assert from 'node:assert/strict'
import test from 'node:test'
import { createExecutionScheduler } from '../packages/engine/src/worlds'
import { get, owner, press, rejects } from './multi-world-execution-fixture.ts'

test('online batches validate both neighbors, retry across closure and preserve the exact current request', () => {
  const entry = owner()
  const scope = entry.world.read().scope
  const s = get(createExecutionScheduler([entry]))
  const batch = [press(1, 49999), press(3, 50001)]
  assert.deepEqual(get(s.enqueue(scope, batch)), ['accepted', 'accepted'])
  batch.length = 0
  rejects(s.enqueue(scope, [press(2, 50002)]), 'execution.revision')
  rejects(s.enqueue(scope, [press(2, 49998)]), 'execution.revision')
  rejects(s.enqueue(scope, [press(2, 50000), press(4, 60000, 2)]), 'execution.source')
  assert.equal(get(s.diagnostics('arena')).queued, 2)
  const rekeyed = { ...press(1, 49999), scope: { generation: 1, id: 'arena' } }
  assert.deepEqual(get(s.enqueue(scope, [press(2, 50000), rekeyed])), ['accepted', 'duplicate'])
  get(s.advance(0.05, 'virtual', { maxSteps: 0 }))
  const saved = get(s.snapshot())
  const pending = get(s.diagnostics('arena'))
  assert.deepEqual(
    [pending.pending, pending.queued, pending.outstanding, pending.remaining],
    [true, 1, 3, 6],
  )
  assert.deepEqual(get(s.enqueue(scope, [press(1, 49999), press(2, 50000)])), ['duplicate', 'duplicate'])
  rejects(s.enqueue(scope, [press(1, 50000)]), 'execution.revision')
  rejects(s.enqueue(scope, [press(4, 50000)]), 'execution.lateInput')
  assert.deepEqual(get(s.snapshot()), saved)
  get(s.enqueue(scope, [press(4, 50001)]))
  assert.deepEqual(get(s.snapshot()).entries[0].world, saved.entries[0].world)
  const first = get(s.advance(0))
  assert.equal(first.notices.length, 6)
  assert.equal(
    first.notices.every((n) => n.turn.every((j) => j.seq === 1)),
    true,
  )
  assert.deepEqual(entry.world.read().state.hits, [1, 2])
  assert.equal(get(s.diagnostics('arena')).outstanding, 2)
  assert.deepEqual(get(s.enqueue(scope, [press(1, 49999)])), ['duplicate'])
  get(s.advance(0.008333))
  assert.equal(get(s.diagnostics('arena')).outstanding, 2)
  get(s.advance(0.008334))
  assert.deepEqual(entry.world.read().state.hits, [1, 2, 3, 4])
  assert.equal(get(s.diagnostics('arena')).outstanding, 0)
  assert.equal(get(s.advance(0)).notices.length, 0)
})

test('preloaded and online inputs agree at the three sides of a 60 Hz deadline', () => {
  for (const at of [49999, 50000, 50001]) {
    const tape = [press(2, at), press(1, at), press(1, at)]
    const a = owner(),
      b = owner()
    const pre = get(createExecutionScheduler([{ ...a, inputs: tape }]))
    const live = get(createExecutionScheduler([b]))
    assert.deepEqual(get(live.enqueue(b.world.read().scope, tape)), [
      'accepted',
      'accepted',
      'duplicate',
    ])
    assert.deepEqual(get(pre.advance(0.05)), get(live.advance(0.05)))
    assert.deepEqual(b.world.read().state.hits, at === 50001 ? [] : [1, 2])
    assert.deepEqual(get(pre.advance(0.016667)), get(live.advance(0.016667)))
    assert.deepEqual(b.world.read().state.hits, [1, 2])
    assert.deepEqual(get(pre.snapshot()), get(live.snapshot()))
  }
})

test('input hysteresis counts the slowest reader, preserves retries and evicts exactly one consumed key', () => {
  const entry = owner(),
    scope = entry.world.read().scope
  const s = get(createExecutionScheduler([entry]))
  const read = () => get(s.diagnostics('arena'))
  const commands = Array.from({ length: 257 }, (_, i) =>
    press(i + 1, i < 127 ? 10000 : i === 127 ? 30000 : 50000),
  )
  rejects(s.enqueue(scope, commands), 'world.inputPressure')
  assert.deepEqual([read().outstanding, read().inputBlocked], [0, false])
  get(s.enqueue(scope, commands.slice(0, 255)))
  rejects(s.enqueue(scope, commands.slice(255)), 'world.inputPressure')
  assert.deepEqual([read().outstanding, read().inputBlocked], [255, false])
  get(s.enqueue(scope, [commands[255]]))
  assert.deepEqual([read().outstanding, read().inputBlocked], [256, true])
  assert.deepEqual(get(s.enqueue(scope, [commands[0]])), ['duplicate'])
  rejects(s.enqueue(scope, [commands[256]]), 'world.inputPressure')
  get(s.advance(0.016667))
  assert.deepEqual([read().outstanding, read().inputBlocked], [129, true])
  rejects(s.enqueue(scope, [commands[256]]), 'world.inputPressure')
  get(s.advance(0.016666))
  assert.deepEqual([read().outstanding, read().inputBlocked], [128, false])
  get(s.enqueue(scope, [commands[256]]))
  get(s.advance(0.016667))
  assert.equal(read().outstanding, 0)
  assert.deepEqual(
    entry.world.read().state.hits,
    commands.map((s) => s.revision),
  )
  rejects(s.enqueue(scope, [commands[0]]), 'execution.lateInput')
  rejects(s.enqueue(scope, [press(1, 50001)]), 'execution.revision')
  assert.deepEqual(get(s.enqueue(scope, [commands[1]])), ['duplicate'])
})

test('registration, source, pause, reentrant access and closure reject atomically', () => {
  const entry = owner(),
    scope = entry.world.read().scope
  const s = get(createExecutionScheduler([entry]))
  rejects(s.enqueue({ ...scope, generation: 2 }, [press(1)]), 'execution.generation')
  for (const item of [
    press(1, 1, 2),
    { ...press(1), source: ['unknown'] },
    { ...press(1), clock: 'other' },
  ])
    rejects(s.enqueue(scope, [item]), 'execution.source')
  rejects(s.enqueue(scope, [press(1, 0)]), 'execution.clock')
  rejects(createExecutionScheduler([entry]), 'world.owner')
  rejects(entry.world.advance({ clock: 'sim', seq: 1, through: 1 }), 'world.owner')
  get(entry.world.setPaused(true))
  rejects(s.enqueue(scope, [press(1)]), 'world.paused')
  get(entry.world.setPaused(false))
  entry.world.subscribe(() => {
    rejects(s.enqueue(scope, [press(1)]), 'world.busy')
    rejects(s.snapshot(), 'world.busy')
    rejects(s.advance(0), 'world.busy')
    rejects(entry.world.setPaused(true), 'world.busy')
  })
  const frame = get(s.advance(0.008333))
  assert.deepEqual(frame.notices[0].receipt, { status: 'committed', warnings: [] })
  entry.world.dispose()
  rejects(s.enqueue(scope, [press(1, 9000)]), 'world.closed')
  assert.deepEqual(get(s.advance(1)).attempts, [])
  assert.equal(get(s.inspect('arena')).elapsed, 8333)
})

test('the host projects only unfunded device time and resumes at a new origin without losing fractional carry', () => {
  const entry = owner()
  const s = get(createExecutionScheduler([{ ...entry, time: { scale: 0.333333 } }]))
  get(s.advance(1 / 120))
  const before = get(s.snapshot())
  const offset = 1 / 120
  const at = get(s.project('arena', offset))
  assert.deepEqual(get(s.snapshot()), before)
  get(s.enqueue(entry.world.read().scope, [press(1, at)]))
  get(s.advance(offset))
  assert.equal(get(s.inspect('arena')).elapsed, at)
  get(entry.world.setPaused(true))
  rejects(s.project('arena', 1), 'world.paused')
  get(s.advance(1))
  get(entry.world.setPaused(false))
  const projected = get(s.project('arena', 0.06))
  get(s.advance(0.06))
  assert.equal(get(s.inspect('arena')).elapsed, projected)
  assert.deepEqual(entry.world.read().state.hits, [1])
})
