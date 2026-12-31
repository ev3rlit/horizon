import assert from 'node:assert/strict'
import test from 'node:test'
import * as input from 'everlight-engine/input'
import * as pattern from 'everlight-engine/pattern'
import type { Result } from 'everlight-engine/result'

function get<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function rejected(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail('Expected ' + code)
  assert.equal(result.error.code, code)
  return result.error.context
}

const jump = input.action('Jump', { type: 'boolean' })
const sprint = input.action('Sprint', { type: 'boolean' })
const plan = get(
  input.compile(
    input.define({
      actions: [jump, sprint],
      contexts: [
        input.context('Character', {
          mappings: [
            input.bind('jump', 'keyboard.Space', jump, pattern.pressed()),
            input.bind('sprint', 'keyboard.ShiftLeft', sprint, pattern.hold({ us: 10 })),
          ],
        }),
      ],
    }),
  ),
)
function key(sequence: number, atUs: number, value: boolean, sourceEpoch = 1): input.Raw {
  return { sourceId: 'Keys', sourceEpoch, sequence, atUs, channel: 'keyboard.Space', value }
}

function assertIdle(s: input.Session) {
  for (const name of ['Jump', 'Sprint']) {
    const state = s.state(name)!
    assert.equal(state.state, 'idle')
    assert.equal(state.value, false)
    assert.deepEqual(state.contributors, [])
  }
  assert.equal(s.diagnostics().queued, 0)
  assert.equal(s.diagnostics().outstanding, 0)
  assert.equal(s.diagnostics().nextDue, null)
}

test('I02/I17 · independent cursors over a day of logical time and repeated ring wraps', () => {
  const s = get(input.open(plan, { capacity: 4, retention: 7, trace: true, traceLimit: 5 }))
  const fast = input.reader(s)
  const paired = input.reader(s)
  let slow = input.reader(s)
  const cycles = 1024
  // Four samples (two repeated values) always produce exactly one three-event lifetime.
  function expected(cycle: number) {
    const n = 3 * cycle
    const t = 90_000_000 * cycle
    return [
      [n + 1, cycle + 1, 'started', t, 4 * cycle + 1],
      [n + 2, cycle + 1, 'triggered', t, 4 * cycle + 1],
      [n + 3, cycle + 1, 'completed', t + 2, 4 * cycle + 3],
    ]
  }
  const rows = (events: input.ActionEvent[]) =>
    events.map((e) => [e.sequence, e.lifetime, e.phase, e.atUs, e.causes[0]!.sequence])
  for (let i = 0; i < cycles; i++) {
    const t = 90_000_000 * i
    for (let j = 0; j < 4; j++) get(s.submit(key(4 * i + j + 1, t + j, j < 2)))
    assert.equal(get(s.advance(t + 3)).processed, 4)
    assert.deepEqual(rows(get(fast.drain())), expected(i))
    assert.deepEqual(get(fast.drain()), [])
    if (i % 2 === 1) assert.deepEqual(rows(get(paired.drain())), [...expected(i - 1), ...expected(i)])
    if (i % 3 === 2) {
      const before = 3 * (i - 2)
      assert.deepEqual(rejected(slow.drain(), 'input.cursorGap'), {
        first: before + 1,
        last: before + 2,
      })
      assert.equal(slow.cursor(), before)
      slow = input.reader(s, before + 2)
      assert.deepEqual(rows(get(slow.drain())), [
        ...expected(i - 2).slice(2),
        ...expected(i - 1),
        ...expected(i),
      ])
    }
  }
  assert.equal(fast.cursor(), 3 * cycles)
  assert.equal(paired.cursor(), fast.cursor())
  assert.equal(s.trace().length, 5)
  assert.equal(s.metrics()['input.events.processed'], 4 * cycles)
  assert.equal(s.metrics()['input.actions.triggered'], cycles)
  assert.equal(s.metrics()['input.events.dropped'], 0)
  assertIdle(s)
  s.close()
})

test('I03/I16/I17 · pending acknowledgments survive observation eviction and a checkpoint', () => {
  const options = { requireAck: true, capacity: 4, retention: 1 }
  const live = get(input.open(plan, options))
  const samples = [true, false, true, false].map((down, i) => key(i + 1, i, down))
  for (const sample of samples) get(live.submit(sample))
  get(live.advance(2))
  const copy = get(input.restore(plan, JSON.parse(JSON.stringify(get(live.snapshot()))), options))
  for (const s of [live, copy]) {
    assert.equal(s.diagnostics().queued, 1)
    assert.equal(s.diagnostics().outstanding, 4)
    rejected(s.ack(4), 'input.cursor')
    for (const [i, sample] of samples.entries()) {
      assert.deepEqual(get(s.submit(sample)), { status: 'duplicate', ordinal: i + 1 })
      rejected(s.submit({ ...sample, value: !sample.value }), 'input.conflict')
    }
    get(s.ack(2))
    assert.equal(s.diagnostics().outstanding, 2)
    rejected(s.submit(samples[0]!), 'input.expired')
    assert.deepEqual(
      get(s.advance(3)).events.map((e) => e.sequence),
      [6],
    )
    assert.equal(s.diagnostics().outstanding, 2)
    assert.deepEqual(get(s.submit(samples[2]!)), { status: 'duplicate', ordinal: 3 })
    get(s.ack(4))
    assertIdle(s)
    s.close()
  }
})

test('I03/I17 · automatic acknowledgment follows processed samples, not the largest ordinal', () => {
  const s = get(input.open(plan, { capacity: 2, retention: 1 }))
  const later = key(1, 20, true)
  const earlier = { ...key(1, 10, true), sourceId: 'Other' }
  get(s.submit(later))
  get(s.submit(earlier))
  get(s.advance(10))
  assert.equal(s.diagnostics().outstanding, 1)
  assert.deepEqual(get(s.submit(later)), { status: 'duplicate', ordinal: 1 })
  rejected(s.submit({ ...later, value: false }), 'input.conflict')
  get(s.submit({ ...earlier, atUs: 15, sequence: 2, value: false }))
  assert.deepEqual(
    get(s.advance(20)).events.map((e) => [e.phase, e.atUs]),
    [
      ['completed', 15],
      ['started', 20],
      ['triggered', 20],
    ],
  )
  assert.equal(s.diagnostics().outstanding, 0)
  rejected(s.submit(later), 'input.expired')
  s.close()
  assertIdle(s)
})

function pressBoth(s: input.Session, epoch: number, t: number) {
  get(s.submit(key(1, t, true, epoch)))
  get(s.submit({ ...key(2, t, true, epoch), channel: 'keyboard.ShiftLeft' }))
  get(s.advance(t))
  assert.equal(s.state('Jump')!.active, true)
  assert.equal(s.state('Sprint')!.state, 'pending')
  assert.equal(s.diagnostics().nextDue, t + 10)
}

test('I05/I10/I17 · pressure cancels active and pending contributions before each deadline', () => {
  const options = { capacity: 2, retention: 2, requireAck: true, record: true }
  const s = get(input.open(plan, options))
  for (let epoch = 1; epoch <= 32; epoch++) {
    const t = 20 * (epoch - 1)
    pressBoth(s, epoch, t)
    rejected(s.submit(key(3, t + 10, false, epoch)), 'input.capacity')
    const events = get(s.advance(t + 10)).events
    assert.deepEqual(
      events.map((e) => [e.actionId, e.phase, e.reason, e.lifetime]),
      [
        ['Jump', 'canceled', 'gap', epoch],
        ['Sprint', 'canceled', 'gap', epoch],
      ],
    )
    get(s.ack(2 * epoch))
    rejected(s.submit(key(3, t + 11, false, epoch)), 'input.generation')
    assert.deepEqual(get(s.advance(t + 19)).events, [])
    assertIdle(s)
  }
  const tape = s.recording()
  assert.equal(tape.events.length, 32 * 5)
  assert.deepEqual(get(input.replay(plan, tape, options)), tape.events)
  s.close()
})

test('I05/I16 · closing twice cancels each lifetime once and leaves a replayable final record', () => {
  const options = { record: true, requireAck: true }
  const s = get(input.open(plan, options))
  pressBoth(s, 1, 0)
  const reader = input.reader(s, 3)
  s.close()
  s.close()
  assertIdle(s)
  assert.deepEqual(
    get(reader.drain()).map((e) => [e.actionId, e.phase, e.reason]),
    [
      ['Jump', 'canceled', 'close'],
      ['Sprint', 'canceled', 'close'],
    ],
  )
  assert.deepEqual(get(reader.drain()), [])
  const tape = s.recording()
  rejected(s.ack(2), 'input.closed')
  rejected(s.advance(10), 'input.closed')
  rejected(s.submit(key(3, 11, false)), 'input.closed')
  assert.deepEqual(s.recording(), tape)
  assert.deepEqual(get(input.replay(plan, tape, options)), tape.events)
})

test('I02/I16/I17 · checkpoint a long recording and continue past both observation and recording boundaries', () => {
  const size = 8192
  const options = { record: true, capacity: 4, retention: size }
  const s = get(input.open(plan, options))
  for (let i = 1; i <= size; i++) {
    get(s.submit(key(i, i, i % 2 === 1)))
    if (i % 4 === 0) get(s.advance(i))
  }
  const bundle = get(s.snapshot())
  const cursor = (size / 2) * 3
  assert.equal(bundle.boundary.cursor, cursor)
  const restored = get(input.restore(plan, JSON.parse(JSON.stringify(bundle)), options))
  assert.deepEqual(rejected(restored.read(), 'input.cursorGap'), { first: 1, last: cursor - size })
  const suffix = get(restored.read(cursor - size))
  assert.equal(suffix.length, size)
  for (const [i, event] of suffix.entries()) assert.equal(event.sequence, cursor - size + i + 1)
  assert.deepEqual(get(restored.submit(key(1, 1, true))), { status: 'duplicate', ordinal: 1 })
  for (const i of [size + 1, size + 2]) get(restored.submit(key(i, i, i % 2 === 1)))
  get(restored.advance(size + 2))
  rejected(restored.submit(key(1, 1, true)), 'input.expired')
  assert.deepEqual(get(s.read(cursor)), [])
  const tape = restored.recording()
  const replay = get(input.replay(plan, tape, options))
  assert.equal(replay.length, cursor + 3)
  for (const [i, e] of replay.entries()) {
    const cycle = Math.floor(i / 3)
    assert.equal(e.phase, ['started', 'triggered', 'completed'][i % 3])
    assert.equal(e.sequence, i + 1)
    assert.equal(e.lifetime, cycle + 1)
    assert.equal(e.atUs, 2 * cycle + (i % 3 === 2 ? 2 : 1))
  }
  assertIdle(restored)
  s.close()
  restored.close()
})
