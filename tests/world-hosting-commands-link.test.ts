import assert from 'node:assert/strict'
import test from 'node:test'
import { composeRooms, roomFragment, type RoomDeclaration } from '../packages/engine/src/hosting'
import { linkHosting } from '../packages/engine/src/hosting/link'
import { counter as count, metricProcessor } from '../packages/engine/src/metrics'
import { network } from '../packages/engine/src/network'
import { EngineFault } from '../packages/engine/src/result'
import { counter } from './network-counter'

const shop: RoomDeclaration = {
  id: 'shop',
  world: 'Store',
  owner: 'worldRuntime',
  driver: { kind: 'manual', source: 'manual' },
  publish: { replication: 'policy', after: 'step' },
  recovery: 'volatile',
}
const command = { version: 2, boundary: 'beforeStep', history: 2 } as const
const fragment = (source: string, commands: unknown) =>
  roomFragment(source, { version: 1, rooms: [{ id: 'shop', commands }] })
const base = roomFragment('base', { version: 1, rooms: [shop] })
const input = fragment('input', command)
const timed = composeRooms(base, input)
const project = (game = counter().game, source = 'manual') => ({
  version: 1,
  definitions: [{ id: 'Store', game, clock: { source, hz: 120 } }],
})

function reject(code: string, run: () => unknown) {
  try {
    run()
  } catch (error) {
    assert.ok(error instanceof EngineFault)
    assert.equal(error.data.code, 'hosting.' + code)
    assert.equal(error.data.phase, 'compile')
    return error.data
  }
  assert.fail('Expected hosting.' + code)
}

test('H1: only the room with a v2 fragment enables writes on a shared Network policy', () => {
  const policy = counter()
  const view = roomFragment('view', { version: 1, rooms: [{ ...shop, id: 'gallery' }] })
  const parts = composeRooms(view, timed)
  const linked = linkHosting(parts, project(), { policy })
  const regrouped = composeRooms(input, composeRooms(view, base))
  assert.deepEqual(
    linkHosting(JSON.parse(JSON.stringify(regrouped)), project(), { policy }).report,
    linked.report,
  )
  const room = linked.room('shop')
  const spectator = linked.room('gallery')
  assert.equal(room.fields, spectator.fields)
  assert.equal(spectator.report.writable, false)
  assert.equal(spectator.report.attach, true)
  assert.equal('commands' in spectator.report, false)
  assert.deepEqual(room.paths.commands, ['input', 'rooms', 0, 'commands'])
  assert.deepEqual(room.report.commands, command)
  assert.ok(Object.isFrozen(room.report.commands))
  assert.equal(room.report.open, true)
  assert.equal(room.report.attach, false)
  assert.equal(room.report.writable, true)
  assert.equal(room.report.watch, true)
  assert.equal(room.report.recoverable, false)
  assert.doesNotMatch(JSON.stringify(room.report), /purchaseItem|unitPrice|supply.insufficient/)
  policy.grants![0].peer = 'Bo'
  assert.deepEqual(
    room.actions.list('Ada')?.map((action) => action.id),
    ['buy'],
  )
  assert.equal(room.actions.list('Bo'), undefined)
  delete policy.grants
  assert.equal(linkHosting(timed, project(), { policy }).room('shop').actions.list('Ada'), undefined)
})

test('H1: malformed commands and unsafe history bounds fail at their source', () => {
  for (const history of [-1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1, '2']) {
    const problem = reject('invalid', () => fragment('bad', { ...command, history }))
    assert.deepEqual(problem.path, ['bad', 'rooms', 0, 'commands', 'history'])
  }
  for (const overrides of [{ version: 1 }, { boundary: 'afterStep' }, { peer: 'Ada' }])
    reject('invalid', () => fragment('bad', { ...command, ...overrides }))
  reject('invalid', () => fragment('bad', { version: 2, history: 1 }))
})

test('H1: duplicate command declarations keep both paths in either grouping', () => {
  const extra = fragment('other', command)
  for (const parts of [composeRooms(timed, extra), composeRooms(extra, input, base)]) {
    const problem = reject('conflict', () => linkHosting(parts, project(), { policy: counter() }))
    assert.deepEqual(problem.path, ['input', 'rooms', 0, 'commands'])
    assert.deepEqual(problem.cause?.path, ['other', 'rooms', 0, 'commands'])
  }
})

test('H1: automatic clocks and cross-world routes cannot open a command room', () => {
  const policy = counter()
  for (const source of ['realtime', 'virtual']) {
    const automatic = roomFragment('auto', {
      version: 1,
      rooms: [{ ...shop, driver: { kind: source, source } }],
    })
    const problem = reject('unsupported', () =>
      linkHosting(composeRooms(automatic, input), project(policy.game, source), { policy }),
    )
    assert.deepEqual(problem.path, ['project', 'definitions', 0, 'clock', 'source'])
  }
  const routed = {
    ...project(),
    routes: [
      {
        id: 'sale',
        from: 'Store',
        to: 'Store',
        output: 'supplied',
        event: 'emptyStock',
        target: 'Counter',
      },
    ],
  }
  const problem = reject('unsupported', () => linkHosting(timed, routed, { policy }))
  assert.deepEqual(problem.path, ['project', 'routes'])
  assert.equal(linkHosting(base, routed, { policy }).room('shop').report.attach, true)
})

test('H1: processor subscriptions must not publish root or scene outputs before step close', () => {
  const ledger = metricProcessor('Ledger').declare({
    owner: 'Counter',
    program: {
      version: 1,
      clock: 'simulation',
      scope: 'player',
      instruments: [count('orders')],
      views: [{ id: 'total', metric: 'orders', op: 'sum' }],
    },
    collectors: [{ output: 'supplied', write: { kind: 'increment', metric: 'orders' } }],
  })
  const policy = network(counter(), ledger)
  const game = project(policy.game)
  const scene = { ...project(), scenes: [{ id: 'Market', game: policy.game }] }
  assert.equal(linkHosting(base, game, { policy }).room('shop').report.open, true)
  const rootFailure = reject('unsupported', () => linkHosting(timed, game, { policy }))
  assert.ok(linkHosting(timed, scene, { policy: counter() }).room('shop').report.open)
  const placed = {
    ...scene,
    definitions: [{ ...scene.definitions[0], scenes: [{ id: 'panel', scene: 'Market' }] }],
  }
  const sceneFailure = reject('unsupported', () => linkHosting(timed, placed, { policy: counter() }))
  assert.deepEqual(rootFailure.path, ['project', 'definitions', 0, 'game', 'processors'])
  assert.deepEqual(sceneFailure.path, ['project', 'scenes', 0, 'game', 'processors'])
})
