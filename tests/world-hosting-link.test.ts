import assert from 'node:assert/strict'
import test from 'node:test'
import { component, emit, entity, event, ref, when } from '../packages/engine/src/composition'
import {
  compileHosting,
  composeRooms,
  roomFragment,
  type RoomDeclaration,
  type RoomFragments,
} from '../packages/engine/src/hosting/index'
import { linkHosting } from '../packages/engine/src/hosting/link'
import { counter as count, metricProcessor } from '../packages/engine/src/metrics'
import { network, replicate, serverOnly } from '../packages/engine/src/network'
import { EngineFault } from '../packages/engine/src/result'
import { counter } from './network-counter'

const shop: RoomDeclaration = {
  id: 'shop',
  world: 'Store',
  owner: 'worldRuntime',
  driver: { kind: 'manual', source: 'manual' },
  publish: { replication: 'store-v1', after: 'step' },
  recovery: 'volatile',
}
const fragment = (source: string, attrs: Partial<RoomDeclaration>) =>
  roomFragment(source, { version: 1, rooms: [{ id: shop.id, ...attrs }] })
const base = fragment('base', { world: shop.world, owner: shop.owner })
const time = fragment('time', { driver: shop.driver })
const view = fragment('view', { publish: shop.publish, recovery: shop.recovery })
const all = composeRooms(base, time, view)
const project = (game = counter().game, source = 'manual', mode = 'fixed') => ({
  version: 1,
  definitions: [{ id: shop.world, game, clock: { source, mode, hz: 120 } }],
})
const link = (rooms: RoomFragments, replication: unknown = counter()) =>
  linkHosting(rooms, project(), { 'store-v1': replication })

function rejected(code: string, fn: () => unknown) {
  try {
    fn()
  } catch (error) {
    assert.ok(error instanceof EngineFault)
    assert.equal(error.data.code, 'hosting.' + code)
    assert.equal(error.data.phase, 'compile')
    return error.data
  }
  assert.fail('Expected hosting.' + code)
}

test('H0-C: grouping and reordering room fragments preserve sources, game and publication scope', () => {
  const first = composeRooms(composeRooms(base, time), view)
  const second = composeRooms(view, composeRooms(time, base))
  assert.deepEqual(first, second)
  const result = link(first)
  assert.deepEqual(result.report, link(JSON.parse(JSON.stringify(second))).report)
  const room = result.room('shop')
  assert.deepEqual(room.spec, shop)
  assert.deepEqual(room.paths.driver, ['time', 'rooms', 0, 'driver'])
  assert.deepEqual(room.paths.publish, ['view', 'rooms', 0, 'publish'])
  assert.equal(room.definition, result.project.definition('Store'))
  assert.equal(room.report, result.report[0])
  assert.equal(room.report.open, true)
  assert.equal(room.report.attach, true)
  assert.equal(room.report.writable, false)
  assert.equal(room.report.recoverable, false)
  assert.deepEqual(room.report.clock, { source: 'manual', mode: 'fixed', hz: 120, scale: 1 })
  assert.deepEqual(room.report.contracts, [{ id: 'supply.preview', version: 1 }])
  assert.deepEqual(room.report.fields, [
    { name: 'Counter.stock', audience: null },
    { name: 'Counter.cash', audience: ['Ada'] },
    { name: 'Counter.items', audience: ['Ada'] },
  ])
  assert.ok(Object.isFrozen(room.report.fields[1].audience))
})

test('H0-C: invalid serialized fragments keep the same source and row across composition and compilation', () => {
  const badTime = JSON.parse(JSON.stringify(time))
  badTime[0].rooms[0].driver.source = 42
  const badView = JSON.parse(JSON.stringify(view))
  badView[0].rooms[0].publish.after = false
  const problem = rejected('invalid', () => composeRooms(base, badTime, view))
  assert.deepEqual(problem.path, ['time', 'rooms', 0, 'driver', 'source'])
  assert.equal(problem.cause?.code, 'schema.invalid')
  assert.deepEqual(problem.cause.path, problem.path)
  for (const parts of [
    [base, badTime, view],
    [badTime, composeRooms(view, base)],
    [[...badView, ...badTime], base],
    [base, [...badTime, ...badView]],
  ]) {
    assert.deepEqual(
      rejected('invalid', () => composeRooms(...parts)),
      problem,
    )
    const result = compileHosting(parts.flat(), project(), { 'store-v1': counter() })
    assert.equal(result.ok, false)
    assert.deepEqual(result.error, problem)
  }
})

test('H0-C: composition checks the whole input before reading fragment names', () => {
  let invoked = 0
  const accessor = {
    ...time[0],
    get source() {
      invoked++
      return 'time'
    },
  }
  const unsafe = rejected('invalid', () => composeRooms(base, [accessor]))
  assert.equal(unsafe.cause?.code, 'declaration.value')
  assert.equal(invoked, 0)
  // Each part fits the declaration budget on its own, but both together do not.
  const many = Array(15_000).fill(time[0])
  const oversized = rejected('invalid', () => composeRooms(many, many))
  assert.equal(oversized.cause?.code, 'declaration.limit')
})

test('H0-C: room types can share compiled plans without merging their identities', () => {
  const other = { ...shop, id: 'arena' }
  const items = roomFragment('types', { version: 1, rooms: [shop, other] })
  other.world = 'Edited'
  const result = link(items)
  assert.deepEqual(
    result.report.map((r) => r.id),
    ['arena', 'shop'],
  )
  assert.equal(result.room('arena').definition, result.room('shop').definition)
  assert.equal(result.room('arena').fields, result.room('shop').fields)
  rejected('invalid', () => result.room('missing'))
})

test('H0-C: even identical singletons are conflicts with both original paths in either order', () => {
  for (const [attr, source, code] of [
    ['owner', 'base', 'owner'],
    ['driver', 'time', 'driver'],
    ['publish', 'view', 'conflict'],
    ['recovery', 'view', 'conflict'],
    ['world', 'base', 'conflict'],
  ] as const) {
    const extra = fragment('z', { [attr]: shop[attr] })
    const problem = rejected(code, () => link(composeRooms(extra, all)))
    assert.deepEqual(
      problem,
      rejected(code, () => link(composeRooms(all, extra))),
    )
    assert.deepEqual(problem.path, [source, 'rooms', 0, attr])
    assert.deepEqual(problem.cause?.path, ['z', 'rooms', 0, attr])
  }
  const extra = fragment('auto', { driver: { kind: 'realtime', source: 'realtime' } })
  const error = rejected('driver', () => link(composeRooms(extra, all)))
  assert.deepEqual(
    error,
    rejected('driver', () => link(composeRooms(all, extra))),
  )
})

test('H0-C: validate fragment data before reading it and resolve required references only at link time', () => {
  let invoked = 0
  const bad = {
    version: 1,
    get rooms() {
      invoked++
      return [shop]
    },
  }
  rejected('invalid', () => roomFragment('bad', bad))
  rejected('invalid', () => roomFragment('v2', { version: 2, rooms: [shop] }))
  rejected('invalid', () =>
    roomFragment('extra', { version: 1, rooms: [{ ...shop, authority: 'Ada' }] }),
  )
  rejected('invalid', () => link(composeRooms(base, time)))
  rejected('invalid', () => link(fragment('absent', { ...shop, world: 'Missing' })))
  rejected('invalid', () => linkHosting(all, project(), {}))
  rejected('invalid', () => linkHosting(all, project(), Object.create({ 'store-v1': counter() })))
  rejected('invalid', () =>
    linkHosting(all, project(), {
      get 'store-v1'() {
        invoked++
        return counter()
      },
    }),
  )
  assert.equal(invoked, 0)
})

test('H0-C: fixed automatic clocks are borrowed once and cannot be assigned a manual driver', () => {
  for (const source of ['virtual', 'realtime']) {
    const input = project(counter().game, source)
    const policies = { 'store-v1': counter() }
    const mismatch = rejected('driver', () => linkHosting(all, input, policies))
    assert.deepEqual(mismatch.path, ['time', 'rooms', 0, 'driver'])
    assert.deepEqual(mismatch.cause?.path, ['project', 'definitions', 0, 'clock', 'source'])
    const actual = fragment('auto', { ...shop, driver: { kind: source, source } })
    const [report] = linkHosting(actual, input, policies).report
    assert.equal(report.open, false)
    assert.equal(report.attach, true)
  }
  const variable = project(counter().game, 'manual', 'variable')
  rejected('unsupported', () => linkHosting(all, variable, { 'store-v1': counter() }))
})

test('H0-C: a second game with matching signals but a different price has no rights to the shop', () => {
  const other = counter()
  const price = other.game.entities[0].components.find((field) => field.id === 'unitPrice')!
  assert.ok(price.kind === 'component')
  price.initial = 5
  const problem = rejected('game', () => link(all, other))
  assert.deepEqual(problem.path, ['project', 'definitions', 0, 'game'])
  assert.deepEqual(problem.cause?.path, ['replications', 'store-v1', 'game'])
})

test('H0-C: invalid fields, scope widening and invalid action grants preserve Network causes', () => {
  const local = counter()
  local.fields.push(replicate(ref('Counter', 'unitPrice'), serverOnly()))
  const hidden = rejected('field', () => link(all, local))
  assert.equal(hidden.cause?.code, 'network.localOnly')
  assert.deepEqual(hidden.cause?.path, ['replications', 'store-v1', 'fields', 3, 'signal'])
  assert.deepEqual(hidden.cause?.cause?.path, [
    'replications',
    'store-v1',
    'contracts',
    0,
    'fields',
    0,
    'signal',
  ])
  const unknown = counter()
  unknown.fields[0].signal.component = 'missing'
  assert.equal(rejected('field', () => link(all, unknown)).cause?.code, 'network.signal')
  const malformed = { ...counter(), fields: [{ ...counter().fields[0], signal: 12 }] }
  assert.equal(rejected('field', () => link(all, malformed)).cause?.code, 'schema.invalid')
  const actions = counter()
  actions.grants![0].action = 'fake'
  assert.equal(rejected('field', () => link(all, actions)).cause?.code, 'network.action')
})

test('H0-C: a durable store, a second runtime kind or a non-step boundary never silently falls back', () => {
  const pending = fragment('persist', { ...shop, recovery: 'durable' })
  const problem = rejected('unsupported', () => link(pending))
  assert.deepEqual(problem.path, ['persist', 'rooms', 0, 'recovery'])
  assert.equal(problem.context.supports, 'volatile')
  rejected('unsupported', () => link(fragment('engine', { ...shop, owner: 'execution' })))
  const publish = { ...shop.publish, after: 'decision' }
  rejected('unsupported', () => link(fragment('step', { ...shop, publish })))
})

test('H0-C: a processor sample cannot be published as a root component', () => {
  const ledger = metricProcessor('Ledger').declare({
    owner: 'Counter',
    program: {
      version: 1,
      clock: 'simulation',
      scope: 'player',
      instruments: [count('orders')],
      views: [{ id: 'total', metric: 'orders', op: 'sum' }],
    },
    collectors: [{ output: 'sale', write: { kind: 'increment', metric: 'orders' } }],
    samples: [{ view: 'total', component: 'count', empty: 0 }],
  })
  const policy = network(
    entity('Counter', component('cash', 20), when(event('trade'), emit('sale', 1))),
    ledger,
    replicate(ref('Ledger', 'count'), serverOnly()),
  )
  const unsupported = rejected('unsupported', () =>
    linkHosting(all, project(policy.game), { 'store-v1': policy }),
  )
  assert.equal(unsupported.context.requires, 'readSample')
  assert.deepEqual(unsupported.path, ['replications', 'store-v1', 'fields', 0, 'signal'])
  const componentOnly = { ...policy, fields: [replicate(ref('Counter', 'cash'), serverOnly())] }
  const hosted = linkHosting(all, project(policy.game), { 'store-v1': componentOnly })
  assert.deepEqual(hosted.report[0].fields, [{ name: 'Counter.cash', audience: null }])
})

test('H0-C: repeated source names cannot make duplicate ownership diagnostics order-dependent', () => {
  for (const key of ['owner', 'driver'] as const) {
    const first = fragment('same', { [key]: shop[key] })
    const second = roomFragment('same', {
      version: 1,
      rooms: [
        { id: 'shop', world: 'Store' },
        { id: 'shop', [key]: shop[key] },
      ],
    })
    const problem = rejected(key, () => link(composeRooms(first, second)))
    assert.deepEqual(
      problem,
      rejected(key, () => link(composeRooms(second, first))),
    )
    assert.deepEqual(problem.path, ['same', 'rooms', 0, key])
    assert.deepEqual(problem.cause?.path, ['same', 'rooms', 1, key])
  }
  const alias = fragment('base', { driver: shop.driver })
  rejected('conflict', () => link(composeRooms(base, alias, view)))
})
