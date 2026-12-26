import assert from 'node:assert/strict'
import test from 'node:test'
import { at, emit, entity, fail, seconds, when } from '../packages/engine/src/composition'
import { network } from '../packages/engine/src/network'
import { hosting } from '../packages/engine/src/public'
import type { Result } from '../packages/engine/src/result'
import { counter } from './network-counter'

function get<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

function denied(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail('Expected ' + code)
  assert.equal(result.error.code, code)
  return result.error
}

function stores(execution = {}, scale = 1) {
  const ready = network(counter(), entity('Gate', when(at(seconds(0)), emit('ready', 1))))
  const broken = network(counter(), entity('Gate', when(at(seconds(0)), fail('gate.jam'))))
  const delayed = network(counter(), entity('Gate', when(at(seconds(0.012)), fail('gate.jam'))))
  const configs = [
    ['good', 'virtual', 'ready'],
    ['bad', 'virtual', 'broken'],
    ['jam', 'virtual', 'delayed'],
    ['manual', 'manual', 'ready'],
    ['realtime', 'realtime', 'ready'],
    ['legacy', 'manual', 'ready'],
  ] as const
  const policies = { ready, broken, delayed }
  const definitions = configs.map(([id, source, policy]) => ({
    id,
    game: policies[policy].game,
    clock: { source, hz: 120, scale },
    execution,
  }))
  const rooms = configs.map(([id, source, replication]) => ({
    id,
    world: id,
    owner: 'worldRuntime',
    driver: { kind: source, source },
    commands: { version: 2, boundary: 'beforeStep', history: 8 },
    ...(id !== 'legacy' && { timing: { seats: ['buyer'], decisionSteps: 2 } }),
    recovery: 'volatile',
    publish: { replication, after: 'step' },
  }))
  return hosting.compileHosting(
    hosting.roomFragment('group', { version: 1, rooms }),
    { version: 1, definitions },
    policies,
  )
}

const member = (roomId: string, type = 'good') => ({ roomId, type, seed: 71 })
const sample = (seq = 1, atUs = 100000) => ({ source: 'virtual' as const, seq, atUs })
function buy({ scope, epoch }: hosting.CommandConnection, sequence = 1): hosting.CommandRequest {
  return { version: 2, kind: 'submit', id: 'buy', value: 2, scope, epoch, sequence }
}

test('H2-A · every lease is reserved before startup and released together on start failure', () => {
  const plan = get(stores())
  const seen: string[] = []
  const first = member('OpeningA')
  const second = member('OpeningB')
  const options: hosting.GroupOptions = { onOutput: (m) => seen.push(m.world.id) }
  const failure = plan.openGroup([first, member(second.roomId, 'bad')], options)
  assert.equal(failure.ok, false)
  assert.equal(seen.length, 0)
  denied(plan.openGroup([first, second], { ...options, nowUs: () => NaN }), 'hosting.time')
  denied(plan.openGroup([first, first], options), 'hosting.owner')
  assert.equal(seen.length, 0)
  const races: Result<unknown>[] = []
  const opened = get(
    plan.openGroup([first, second], {
      onOutput(message) {
        seen.push(message.world.id)
        races.push(plan.open('legacy', second.roomId))
        throw Error('observer')
      },
    }),
  )
  try {
    assert.deepEqual(seen, [first.roomId, second.roomId])
    assert.equal(races.length, 2)
    for (const race of races) denied(race, 'hosting.owner')
    denied(plan.openGroup([member('Fresh'), second]), 'hosting.owner')
    const retry = get(plan.open('legacy', 'Fresh'))
    get(retry.room.close())
    denied(plan.open('legacy', second.roomId), 'hosting.owner')
    assert.deepEqual(
      get(opened.sample(sample())).rooms.map((r) => r.steps),
      [12, 12],
    )
  } finally {
    get(opened.close())
  }
})

test('H2-A · closing a sibling relinquishes exactly its own lease and invalidates pending access', () => {
  const plan = get(stores())
  const group = get(plan.openGroup([member('SiblingA'), member('SiblingB')]))
  try {
    const a = get(group.room('SiblingA'))
    const b = get(group.room('SiblingB'))
    const original = get(a.commands.join('buyer', 'Ada'))
    const viewer = get(a.watch('guest', 'Bo'))
    const delayed = get(a.control.receive(original, buy(original)))
    const remaining = get(b.commands.join('buyer', 'Ada'))
    get(remaining.exchange(buy(remaining)))
    get(a.close())
    denied(group.room('SiblingA'), 'hosting.closed')
    denied(delayed(), 'hosting.stale')
    denied(viewer.poll(), 'hosting.closed')
    const replacement = get(plan.openGroup([member('SiblingA')]))
    try {
      const next = get(get(replacement.room('SiblingA')).commands.join('buyer', 'Ada'))
      assert.notEqual(next.scope.ownerTerm, original.scope.ownerTerm)
      get(a.close())
      denied(plan.open('legacy', 'SiblingA'), 'hosting.owner')
      assert.deepEqual(
        get(group.sample(sample())).rooms.map((r) => [r.roomId, r.steps]),
        [['SiblingB', 12]],
      )
      assert.equal(get(b.control.record()).steps[0].outputs.length, 1)
      assert.equal(get(replacement.inspect()).rooms[0].steps, 0)
      get(group.close())
      get(group.close())
      denied(plan.open('legacy', 'SiblingA'), 'hosting.owner')
      denied(group.sample(sample(2, 200000)), 'hosting.closed')
    } finally {
      get(replacement.close())
    }
  } finally {
    get(group.close())
  }
})

test('H2-A · incompatible group policies are rejected before any start or time allocation', () => {
  denied(stores({ catchUp: 'discard' }), 'hosting.unsupported')
  denied(stores({ visibility: 'visible' }), 'hosting.unsupported')
  denied(stores({}, 2), 'hosting.unsupported')
  const plan = get(stores())
  const seen: string[] = []
  const opts: hosting.GroupOptions = { onOutput: (m) => seen.push(m.world.id) }
  const a = member('ModeA')
  const b = member('ModeB', 'manual')
  denied(plan.open('good', 'ModeA', opts), 'hosting.unsupported')
  denied(plan.open('manual', 'ModeB', opts), 'hosting.unsupported')
  denied(plan.openGroup([a, b], opts), 'hosting.driver')
  denied(plan.openGroup([a, member('ModeB', 'realtime')], opts), 'hosting.driver')
  denied(plan.openGroup([member('ModeB', 'legacy')], opts), 'hosting.unsupported')
  assert.equal(seen.length, 0)
  const auto = get(plan.openGroup([a]))
  const manual = get(plan.openGroup([b]))
  try {
    const room = get(manual.room('ModeB'))
    const buyer = get(room.commands.join('buyer', 'Ada'))
    denied(manual.sample(sample()), 'hosting.driver')
    denied(manual.drain(), 'hosting.driver')
    denied(buyer.exchange(buy(buyer)), 'hosting.driver')
    const current = get(auto.room('ModeA'))
    denied(current.control.decide({ number: 1, after: 0, rows: [] }), 'hosting.driver')
    denied(current.control.resume(1), 'hosting.driver')
    denied(current.control.replay(get(room.control.record())), 'hosting.driver')
    assert.deepEqual(
      get(auto.inspect()).rooms.map((r) => r.steps),
      [0],
    )
    assert.equal(get(room.control.record()).steps.length, 0)
  } finally {
    get(manual.close())
    get(auto.close())
  }
})

test('H2-A · output observers cannot close a group or rewrite the admitted sample and its budget', () => {
  const plan = get(stores())
  const results: Result<unknown>[] = []
  const input = sample()
  const budget = { maxSteps: 1 }
  let group: hosting.HostingGroup
  let room: hosting.TimedRoom
  group = get(
    plan.openGroup([member('Observer')], {
      onOutput({ output }) {
        if (output.name !== 'supplied') return
        input.atUs = 200000
        budget.maxSteps = 20
        results.push(
          group.sample(sample()),
          group.drain(),
          room.close(),
          group.close(),
          room.control.record(),
        )
      },
    }),
  )
  try {
    room = get(group.room('Observer'))
    const buyer = get(room.commands.join('buyer', 'Ada'))
    get(buyer.exchange(buy(buyer)))
    const first = get(group.sample(input, budget))
    assert.deepEqual(
      first.rooms.map((r) => [r.elapsedUs, r.steps]),
      [[100000, 1]],
    )
    assert.deepEqual(group.history(), [{ sample: sample(), limits: { maxSteps: 1 }, result: first }])
    assert.equal(results.length, 5)
    for (const result of results) denied(result, 'hosting.busy')
    assert.deepEqual(get(group.sample(sample())), first)
    assert.equal(get(group.drain()).rooms[0].steps, 12)
    assert.equal(group.history().length, 2)
  } finally {
    get(group.close())
  }
})

test('H2-A · an injected clock cannot close a room while its receipt is being timestamped', () => {
  const plan = get(stores())
  const entry = member('ClockHook')
  let active: hosting.HostingGroup | undefined
  const attempts: Result<unknown>[] = []
  const group = get(
    plan.openGroup([entry], {
      nowUs() {
        if (active) {
          const room = get(active.room(entry.roomId))
          attempts.push(room.close(), active.close())
        }
        return 0
      },
    }),
  )
  try {
    const room = get(group.room(entry.roomId))
    const player = get(room.commands.join('buyer', 'Ada'))
    active = group
    const accepted = player.exchange(buy(player))
    active = undefined
    assert.equal(attempts.length, 2)
    for (const attempt of attempts) denied(attempt, 'hosting.busy')
    assert.equal(get(accepted).kind, 'accepted')
    assert.equal(get(group.sample(sample())).rooms[0].steps, 12)
  } finally {
    get(group.close())
  }
  const reopened = get(plan.openGroup([entry]))
  get(reopened.close())
})

test('H2-C · paused duplicates preserve the accepted step and delayed commands cannot enter closed debt', () => {
  const plan = get(stores())
  const group = get(plan.openGroup([member('Paused')]))
  try {
    const room = get(group.room('Paused'))
    const player = get(room.commands.join('buyer', 'Ada'))
    const first = buy(player)
    const next = buy(player, 2)
    const accepted = get(player.exchange(first))
    const delayed = get(room.control.receive(player, next))
    get(group.sample({ ...sample(), pause: ['Paused'] }, { maxSteps: 0 }))
    assert.deepEqual(get(player.exchange(first)), accepted)
    assert.deepEqual(get(get(room.control.receive(player, first))()), accepted)
    denied(player.exchange(next), 'hosting.paused')
    denied(delayed(), 'hosting.paused')
    get(group.sample({ ...sample(2, 200000), resume: ['Paused'] }))
    denied(delayed(), 'hosting.lateInput')
    assert.equal(get(player.exchange(next)).kind, 'accepted')
    const record = get(room.control.record())
    assert.equal(record.steps.length, 0)
    assert.deepEqual(
      record.pending.flatMap((e) => (e.kind === 'submit' ? [e.step] : [])),
      [1, 13],
    )
    assert.equal(get(group.drain()).rooms[0].steps, 12)
    get(group.sample(sample(3, 208333)))
    assert.deepEqual(
      get(room.control.record()).steps.flatMap((s) => s.outputs.map((o) => [s.steps, o.time])),
      [
        [1, 0],
        [13, 0.1],
      ],
    )
  } finally {
    get(group.close())
  }
})

test('H2-A · replay remains exclusive after completion and identifies the first changed public value', () => {
  const plan = get(stores())
  const auto = get(plan.openGroup([member('Record')]))
  let record: hosting.InputRecord
  try {
    const room = get(auto.room('Record'))
    const ada = get(room.commands.join('buyer', 'Ada'))
    get(ada.exchange(buy(ada)))
    get(auto.sample(sample()))
    record = get(room.control.record())
  } finally {
    get(auto.close())
  }
  const manual = get(plan.openGroup([member('Replay', 'manual'), member('Diverged', 'manual')]))
  try {
    const good = get(manual.room('Replay'))
    const bad = get(manual.room('Diverged'))
    const replay = get(good.control.replay(record))
    assert.equal(replay.steps.length, 12)
    denied(good.control.replay(record), 'hosting.driver')
    denied(good.control.decide({ number: 1, after: 12, rows: [] }), 'hosting.driver')
    const changed = {
      ...record,
      steps: record.steps.map((s, i) => (i === 2 ? { ...s, values: [0] } : s)),
    }
    const err = denied(bad.control.replay(changed), 'hosting.divergence')
    assert.deepEqual(err.path, ['steps', 2, 'values'])
    denied(good.commands.join('buyer', 'Ada'), 'hosting.driver')
    assert.deepEqual(get(good.control.record()), replay)
  } finally {
    get(manual.close())
  }
})

test('H2-E · failed work stays unknown and a sibling keeps advancing on the next sample', () => {
  const published: string[] = []
  const plan = get(stores())
  let now = 0
  const group = get(
    plan.openGroup([member('Faulty', 'jam'), member('Survivor')], {
      nowUs: () => now,
      onOutput: ({ world, output }) => {
        if (output.name === 'supplied') published.push(world.id)
      },
    }),
  )
  try {
    const a = get(group.room('Faulty'))
    const viewer = get(a.watch('guest', 'Bo'))
    const ada = get(a.commands.join('buyer', 'Ada'))
    const first = buy(ada)
    const second = buy(ada, 2)
    get(ada.exchange(first))
    now = 8333
    get(ada.exchange(second))
    const ledger = (request: hosting.CommandRequest) =>
      get(ada.exchange({ version: 2, kind: 'lookup', scope: ada.scope, epoch: ada.epoch, request }))
    const head = get(group.sample(sample()))
    const failed = head.rooms.find((r) => r.roomId === 'Faulty')!
    assert.equal(failed.failedAtUs, 16667)
    assert.equal(failed.positionUs, 8333)
    assert.equal(failed.failure?.code, 'gate.jam')
    const frame = get(viewer.poll())
    assert.equal(frame.state, 'halted')
    assert.equal(frame.point.steps, 1)
    assert.equal(ledger(first).kind, 'final')
    assert.equal(ledger(second).kind, 'unknown')
    denied(ada.exchange(buy(ada, 3)), 'hosting.halted')
    const tail = get(group.sample(sample(2, 200000)))
    assert.equal(tail.rooms.find((r) => r.roomId === 'Survivor')!.steps, 24)
    assert.deepEqual(
      tail.rooms.find((r) => r.roomId === 'Faulty'),
      failed,
    )
    assert.deepEqual(published, ['Faulty'])
    assert.equal(get(a.control.record()).steps.length, 1)
  } finally {
    get(group.close())
  }
})
