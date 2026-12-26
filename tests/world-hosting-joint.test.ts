import assert from 'node:assert/strict'
import test from 'node:test'
import { ref, type Result } from '../packages/engine/src/composition'
import { hosting } from '../packages/engine/src/public'
import { duel } from './world-hosting/duel'

function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

function denied(result: Result<unknown>, code: string) {
  if (result.ok) assert.fail('Expected ' + code)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
}

function arena(source: 'manual' | 'virtual', shielded = false, health?: number[]) {
  const policy = duel(shielded, health)
  const rooms = hosting.roomFragment('duel', {
    version: 1,
    rooms: [
      {
        id: 'match',
        world: 'Duel',
        owner: 'worldRuntime',
        driver: { kind: source, source },
        publish: { replication: 'policy', after: 'step' },
        recovery: 'volatile',
        commands: { version: 2, boundary: 'beforeStep', history: 8 },
        timing: {
          seats: ['left', 'right'],
          decisionSteps: 12,
          levels: [{ action: 'move', neutral: 0, holdSteps: 2 }],
          simultaneous: [{ actions: ['fireAda', 'fireBo'], resolve: 'duelHit' }],
        },
      },
    ],
  })
  const project = {
    version: 1,
    definitions: [{ id: 'Duel', game: policy.game, clock: { source, hz: 120 } }],
  }
  return take(hosting.compileHosting(rooms, project, { policy }))
}

function join(room: hosting.TimedRoom) {
  const ada = take(room.commands.join('left', 'Ada'))
  const bo = take(room.commands.join('right', 'Bo'))
  const watch = take(room.watch('camera', 'Viewer'))
  const view = hosting.spectatorView(watch)
  function inspect() {
    const frame = take(watch.poll(view.after))
    take(view.accept(frame))
    const actor = (id: string) => ['health', 'energy', 'readyAt'].map((key) => view.read(ref(id, key)))
    return {
      steps: frame.point.steps,
      x: view.read(ref('Walker', 'x')),
      ada: actor('Ada'),
      bo: actor('Bo'),
    }
  }
  return { ada, bo, inspect }
}

function submit(
  player: hosting.CommandConnection,
  sequence: number,
  id: string,
  value?: number,
): hosting.CommandRequest {
  return {
    version: 2,
    scope: player.scope,
    epoch: player.epoch,
    kind: 'submit',
    sequence,
    id,
    ...(value !== undefined && { value }),
  }
}

const row = (player: hosting.CommandConnection, ...actions: hosting.CommandRequest[]) => ({
  participantId: player.scope.participantId,
  actions,
})

const ids = ['east', 'west']
const entries = ids.map((roomId) => ({ type: 'match', roomId, seed: 71 }))

test('H2-C: opposite request orders share one verdict, with only the protected target refusing a hit', () => {
  for (const shielded of [false, true]) {
    const contacts: string[] = []
    const group = take(
      arena('virtual', shielded).openGroup(entries, {
        onOutput: ({ world, output }) => contacts.push([world.id, output.name, output.value].join(':')),
      }),
    )
    try {
      const matches = ids.map((name, i) => {
        const room = take(group.room(name))
        const { ada, bo, inspect } = join(room)
        const first = submit(ada, 1, 'fireAda')
        const second = submit(bo, 1, 'fireBo')
        const fireAda = () => take(ada.exchange(first))
        const fireBo = () => take(bo.exchange(second))
        const calls = i ? [fireBo, fireAda] : [fireAda, fireBo]
        for (const call of calls) assert.equal(call().kind, 'accepted')
        assert.equal(fireAda().kind, 'accepted')
        denied(ada.exchange(submit(ada, 2, 'fireAda')), 'hosting.conflict')
        assert.equal(inspect().steps, 0)
        return { room, fireAda, fireBo, inspect }
      })
      const result = take(group.sample({ source: 'virtual', seq: 1, atUs: 8333 }))
      assert.deepEqual(result.failures, [])
      for (const { room, fireAda, fireBo, inspect } of matches) {
        const reply = fireAda()
        assert.ok(reply.kind === 'final')
        assert.equal(reply.status, shielded ? 'rejected' : 'applied')
        if (reply.status === 'rejected') assert.equal(reply.code, 'target.shielded')
        const other = fireBo()
        assert.ok(other.kind === 'final' && other.status === 'applied')
        assert.equal(other.inputUs, 0)
        assert.deepEqual(inspect(), {
          steps: 1,
          x: 0,
          ada: shielded ? [0, 7, 0] : [0, 4, 250000],
          bo: [shielded ? 4 : 0, 4, 250000],
        })
        const step = take(room.control.record()).steps[0]
        assert.deepEqual(
          step.applied.map((a) => a.id),
          ['move', 'fireAda', 'fireBo'],
        )
        assert.equal(step.finals.length, 2)
      }
      take(group.sample({ source: 'virtual', seq: 2, atUs: 16667 }))
      for (const id of ids) {
        assert.deepEqual(
          contacts.filter((entry) => entry.startsWith(id + ':')),
          Array(shielded ? 1 : 2).fill(id + ':contact:0'),
        )
      }
    } finally {
      take(group.close())
    }
  }
})

test('H2-C: move holds twice, presses do not repeat, and a delayed new input cannot join a closed step', () => {
  const group = take(arena('virtual').openGroup([entries[0]]))
  try {
    const room = take(group.room('east'))
    const { ada, bo, inspect } = join(room)
    const move = submit(ada, 1, 'move', 1)
    const fire = submit(ada, 2, 'fireAda')
    const delayed = take(room.control.receive(bo, submit(bo, 1, 'fireBo')))
    take(ada.exchange(move))
    take(ada.exchange(fire))
    take(group.sample({ source: 'virtual', seq: 1, atUs: 8333 }))
    denied(delayed(), 'hosting.lateInput')
    assert.equal(take(room.commands.inspect(bo.scope.participantId)).acceptedThrough, 0)
    assert.equal(take(ada.exchange(fire)).kind, 'final')
    ada.close()
    take(group.sample({ source: 'virtual', seq: 2, atUs: 33333 }))
    assert.deepEqual(inspect(), { steps: 4, x: 3, ada: [4, 4, 250000], bo: [0, 7, 0] })
    const { steps } = take(room.control.record())
    assert.deepEqual(
      steps.map((s) => s.applied.map((a) => a.source)),
      [['command', 'command'], ['hold'], ['hold'], ['neutral']],
    )
    assert.deepEqual(
      steps.map((s) => s.applied[0].value),
      [1, 1, 1, 0],
    )
    assert.deepEqual(
      steps.map((s) => s.outputs.length),
      [1, 0, 0, 0],
    )
    assert.deepEqual(
      steps.map((s) => s.finals.length),
      [2, 0, 0, 0],
    )
    assert.equal(take(room.commands.inspect(ada.scope.participantId)).finalizedThrough, 2)
  } finally {
    take(group.close())
  }
})

test('H2-C: manual validation reserves every seat together, then a 1+11 budget completes the same decision', () => {
  const group = take(arena('manual').openGroup(entries))
  try {
    const room = take(group.room('east'))
    const { ada, bo, inspect } = join(room)
    const other = take(group.room('west'))
    const second = join(other)
    const move = submit(ada, 1, 'move', -1)
    const fire = submit(ada, 2, 'fireAda')
    const left = row(ada, move, fire)
    const right = row(bo, submit(bo, 1, 'fireBo'))
    const decision = { number: 1, after: 0, rows: [left, right] }
    const { decide, resume, record } = room.control
    denied(ada.exchange(move), 'hosting.driver')
    denied(group.sample({ source: 'virtual', seq: 1, atUs: 100000 }), 'hosting.driver')
    const waiting = take(decide({ ...decision, rows: [left] }))
    assert.deepEqual(waiting, { number: 1, status: 'waiting', steps: 0, positionUs: 0 })
    denied(decide({ ...decision, rows: [left, row(bo, submit(bo, 1, 'fireAda'))] }), 'network.authority')
    denied(decide({ ...decision, rows: [left, left] }), 'hosting.conflict')
    denied(
      decide({ ...decision, rows: [row(ada, move, submit(ada, 2, 'move', 1)), right] }),
      'hosting.conflict',
    )
    for (const player of [ada, bo]) {
      const state = take(room.commands.inspect(player.scope.participantId))
      assert.equal(state.acceptedThrough, 0)
      assert.equal(state.finalizedThrough, 0)
    }
    assert.ok(take(record()).pending.every((e) => e.kind === 'join'))
    assert.equal(
      take(other.control.decide({ ...decision, rows: [row(second.ada), row(second.bo)] })).steps,
      12,
    )
    assert.equal(inspect().steps, 0)
    assert.equal(second.inspect().steps, 12)

    const first = take(decide(decision, 1))
    assert.deepEqual(first, { number: 1, status: 'budget', steps: 1, positionUs: 8333 })
    assert.deepEqual(take(decide(decision)), first)
    assert.deepEqual(take(resume(1, 0)), first)
    denied(decide({ ...decision, rows: [left, row(bo)] }), 'hosting.conflict')
    denied(decide({ number: 2, after: 1, rows: [row(ada), row(bo)] }), 'hosting.busy')
    denied(room.commands.join('left', 'Ada'), 'hosting.busy')
    const completed = take(resume(1, 11))
    assert.deepEqual(completed, { number: 1, status: 'completed', steps: 12, positionUs: 100000 })
    assert.deepEqual(take(decide(decision)), completed)
    assert.deepEqual(inspect(), { steps: 12, x: -12, ada: [0, 4, 250000], bo: [0, 4, 250000] })
    const history = take(record())
    assert.equal(history.steps[0].outputs.length, 2)
    assert.equal(history.steps[0].finals.length, 3)
    for (const step of history.steps.slice(1)) {
      assert.deepEqual(step.applied, [{ id: 'move', seat: 'left', source: 'hold', value: -1 }])
      assert.deepEqual(step.outputs, [])
      assert.deepEqual(step.finals, [])
    }
    const neutral = { number: 2, after: 12, rows: [row(ada), row(bo)] }
    assert.equal(take(decide(neutral)).steps, 24)
    assert.equal(inspect().x, -12)
    assert.equal(take(record()).steps[12].applied[0].source, 'neutral')
    assert.equal(take(room.commands.inspect(ada.scope.participantId)).acceptedThrough, 2)
  } finally {
    take(group.close())
  }
})

test('H2-C: replacing a held seat clears its movement, preserves cancellation and replays the same decisions', () => {
  const live = take(arena('virtual').openGroup([entries[0]]))
  let history: hosting.InputRecord
  try {
    const east = take(live.room('east'))
    const { ada } = join(east)
    take(ada.exchange(submit(ada, 1, 'move', 1)))
    take(live.sample({ source: 'virtual', seq: 1, atUs: 8333 }))
    const original = submit(ada, 2, 'fireAda')
    assert.equal(take(ada.exchange(original)).kind, 'accepted')
    const next = take(east.commands.join('left', 'Ada'))
    assert.notEqual(next.scope.participantId, ada.scope.participantId)
    denied(ada.exchange(original), 'hosting.stale')
    take(live.sample({ source: 'virtual', seq: 2, atUs: 16667 }))
    const retired = take(east.commands.history(ada.scope.participantId))
    const cancelled = take(
      retired.exchange({
        version: 2,
        scope: retired.scope,
        epoch: retired.epoch,
        kind: 'lookup',
        request: original,
      }),
    )
    assert.ok(cancelled.kind === 'final' && cancelled.status === 'cancelled')
    assert.equal('inputUs' in cancelled, false)
    take(next.exchange(submit(next, 1, 'move', -1)))
    take(next.exchange(submit(next, 2, 'fireAda')))
    take(live.sample({ source: 'virtual', seq: 3, atUs: 50000 }))
    history = take(east.control.record())
    assert.deepEqual(
      history.steps.map((step) => step.applied[0].value),
      [1, 0, -1, -1, -1, 0],
    )
    assert.deepEqual(
      history.steps.map((step) => step.outputs.length),
      [0, 0, 1, 0, 0, 0],
    )
  } finally {
    take(live.close())
  }
  const manual = take(arena('manual').openGroup([entries[1]]))
  try {
    const west = take(manual.room('west'))
    const replayed = take(west.control.replay(JSON.parse(JSON.stringify(history))))
    assert.deepEqual(
      replayed.steps.map(({ outputs, values }) => [outputs, values]),
      history.steps.map(({ outputs, values }) => [outputs, values]),
    )
    denied(west.control.replay(history), 'hosting.driver')
    denied(west.control.decide({ number: 1, after: 6, rows: [] }), 'hosting.driver')
  } finally {
    take(manual.close())
  }
})

test('H2-C · linking requires distinct seats and valid levels, no unresolved rule or alternate grant for a grouped event', () => {
  const policy = duel()
  const fire = policy.commands!.find((op) => op.id === 'fireAda')!
  const def = {
    id: 'match',
    world: 'Duel',
    owner: 'worldRuntime',
    driver: { kind: 'manual', source: 'manual' },
    publish: { replication: 'policy', after: 'step' },
    recovery: 'volatile',
    commands: { version: 2, boundary: 'beforeStep', history: 8 },
  }
  const action = { actions: ['fireAda', 'fireBo'], resolve: 'duelHit' }
  const timing = { seats: ['left', 'right'], simultaneous: [action] }
  const link = (policy: ReturnType<typeof duel>, input: unknown) =>
    hosting.compileHosting(
      hosting.roomFragment('rules', { version: 1, rooms: [{ ...def, timing: input }] }),
      {
        version: 1,
        definitions: [{ id: 'Duel', game: policy.game, clock: { source: 'manual', hz: 120 } }],
      },
      { policy },
    )
  denied(link(policy, { ...timing, seats: ['left', 'left'] }), 'hosting.conflict')
  denied(
    link(policy, { ...timing, levels: [{ action: 'move', neutral: 2, holdSteps: 0 }] }),
    'hosting.invalid',
  )
  denied(
    link(policy, { ...timing, simultaneous: [{ ...action, resolve: 'absent' }] }),
    'hosting.invalid',
  )
  const alias = {
    ...policy,
    commands: [...policy.commands!, { ...fire, id: 'another' }],
    grants: [
      ...policy.grants!,
      { kind: 'grant' as const, peer: 'Ada', action: 'another', rejections: [] },
    ],
  }
  denied(link(alias, timing), 'hosting.conflict')
})
test('H2-C · contacts follow seats even when strike declaration and arrival both put the other player first', () => {
  const contacts: number[] = []
  const group = take(
    arena('virtual', false, [8, 10]).openGroup([entries[0]], {
      onOutput: ({ output }) => {
        if (output.name === 'contact') contacts.push(output.value)
      },
    }),
  )
  try {
    const room = take(group.room('east'))
    const bo = take(room.commands.join('left', 'Bo'))
    const ada = take(room.commands.join('right', 'Ada'))
    take(ada.exchange(submit(ada, 1, 'fireAda')))
    take(bo.exchange(submit(bo, 1, 'fireBo')))
    assert.deepEqual(take(group.sample({ source: 'virtual', seq: 1, atUs: 8333 })).failures, [])
    assert.deepEqual(contacts, [2, 4])
    const recorded = take(room.control.record()).steps[0]
    assert.deepEqual(
      recorded.applied.filter((a) => a.id.startsWith('fire')).map((a) => a.id),
      ['fireBo', 'fireAda'],
    )
    assert.deepEqual(
      recorded.outputs.map((o) => o.value),
      [2, 4],
    )
  } finally {
    take(group.close())
  }
})
