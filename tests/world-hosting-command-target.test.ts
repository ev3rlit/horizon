import assert from 'node:assert/strict'
import test from 'node:test'
import {
  component,
  emit,
  entity,
  event,
  increment,
  payload,
  ref,
  sequence,
  set,
  when,
} from '../packages/engine/src/composition'
import { compileDomain, domain, integerInput, sphere, sweep } from '../packages/engine/src/domains'
import { grant, network, replicate, serverOnly } from '../packages/engine/src/network'
import { hosting, runtime } from '../packages/engine/src/public'
import type { Result } from '../packages/engine/src/result'

function take<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

function denied(result: Result<unknown>, code: string) {
  assert.ok(!result.ok)
  assert.equal(result.error.code, code)
}

const target = (name: string) =>
  entity(
    name,
    component('x', 0),
    component('marks', 0),
    when(event('move'), set('x', payload())),
    when(event('mark'), sequence(increment('marks', payload()), emit('marked', payload()))),
  )

const range = domain(
  target('Back'),
  target('Front'),
  sphere('Back', [ref('Back', 'x'), 0, 4], 0.5),
  sphere('Front', [ref('Front', 'x'), 0, 2], 0.5),
  sweep('probe', 'mark', { from: [0, 0, 0], to: [0, 0, 5], input: integerInput(1, 3) }),
)
const front = ref('Front', 'marks')
const back = ref('Back', 'marks')

test('H1-B control: a direct sweep sees the first remaining target and checks arguments even on a miss', () => {
  const direct = compileDomain(range).create({ seed: 71 })
  try {
    assert.equal(take(direct.act('probe', 1)).contact?.entity, 'Front')
    take(direct.run.trySend('move', 2, 'Front'))
    assert.equal(take(direct.act('probe', 3)).contact?.entity, 'Back')
    take(direct.run.trySend('move', 2, 'Back'))
    denied(direct.act('probe', 4), 'domain.argument')
    denied(direct.act('probe', 2), 'physics.miss')
    assert.deepEqual([direct.run.read(front), direct.run.read(back)], [1, 3])
  } finally {
    direct.run.dispose()
  }
})

test('H1-B: a hosted sweep resolves contact at its own FIFO position and keeps a miss after the scene changes', () => {
  const policy = network(
    range,
    grant('Ada', 'probe', 'physics.miss'),
    replicate(front, serverOnly()),
    replicate(back, serverOnly()),
  )
  const rooms = hosting.roomFragment('training', {
    version: 1,
    rooms: [
      {
        id: 'practice',
        world: 'Range',
        owner: 'worldRuntime',
        driver: { kind: 'manual', source: 'manual' },
        publish: { replication: 'policy', after: 'step' },
        recovery: 'volatile',
        commands: { version: 2, boundary: 'beforeStep', history: 4 },
      },
    ],
  })
  const project = {
    version: 1,
    definitions: [{ id: 'Range', game: policy.game, clock: { source: 'manual', hz: 120 } }],
  }
  const plan = take(hosting.compileHosting(rooms, project, { policy }))
  const outputs: [string, number][] = []
  const { session, room } = take(
    plan.open('practice', 'range', {
      seed: 71,
      onOutput: ({ output }) => outputs.push([output.entity, output.value]),
    }),
  )
  try {
    const live = runtime.host(session)
    const h = live.list()[0]
    const scores = () => [live.read(h, front), live.read(h, back)]
    const connection = take(room.commands!.join('seat', 'Ada'))
    const { scope, epoch } = connection
    const header = { version: 2, scope, epoch }
    const probe = (sequence: number, value: number) => ({
      ...header,
      kind: 'submit',
      sequence,
      id: 'probe',
      value,
    })
    const lookup = (request: ReturnType<typeof probe>) =>
      take(connection.exchange({ ...header, kind: 'lookup', request }))
    const first = probe(1, 1)
    const second = probe(2, 3)
    const third = probe(3, 2)
    denied(connection.exchange({ ...first, target: 'Back' }), 'schema.invalid')
    denied(connection.exchange({ ...first, id: 'mark' }), 'network.authority')
    denied(connection.exchange(probe(1, 4)), 'network.argument')
    denied(connection.exchange(probe(1, 1.5)), 'network.argument')
    assert.equal(live.inspect(h).pending, 0)
    assert.equal(lookup(first).kind, 'notAccepted')

    assert.equal(take(connection.exchange(first)).kind, 'accepted')
    live.post(h, 'move', 2, live.entity(h, 'Front'))
    assert.equal(take(connection.exchange(second)).kind, 'accepted')
    live.post(h, 'move', 2, live.entity(h, 'Back'))
    assert.equal(take(connection.exchange(third)).kind, 'accepted')
    assert.equal(live.inspect(h).pending, 5)
    assert.deepEqual(scores(), [0, 0])
    assert.deepEqual(outputs, [])

    live.step(h)
    assert.deepEqual(scores(), [1, 3])
    assert.deepEqual(outputs, [
      ['Front', 1],
      ['Back', 3],
    ])
    const final = {
      ...header,
      requestEpoch: epoch,
      kind: 'final',
      step: 1,
      inputUs: 0,
      point: { steps: 1, positionUs: 8333 },
    }
    assert.deepEqual(lookup(first), { ...final, sequence: 1, status: 'applied' })
    assert.deepEqual(lookup(second), { ...final, sequence: 2, status: 'applied' })
    const miss = { ...final, sequence: 3, status: 'rejected', code: 'physics.miss' }
    assert.deepEqual(lookup(third), miss)

    live.post(h, 'move', 0, live.entity(h, 'Front'))
    live.step(h)
    assert.deepEqual(take(connection.exchange(third)), miss)
    assert.equal(live.inspect(h).pending, 0)
    assert.equal(take(connection.exchange(probe(4, 2))).kind, 'accepted')
    live.step(h)
    assert.deepEqual(scores(), [3, 3])
    assert.deepEqual(outputs, [
      ['Front', 1],
      ['Back', 3],
      ['Front', 2],
    ])
  } finally {
    take(room.close())
  }
})
