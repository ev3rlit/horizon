import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { parse } from 'yaml'
import {
  compileNetwork,
  network,
  replicate,
  serverOnly,
  visibleTo,
} from '../../../src/engine/network/index.js'
import { compilePersistence, memoryStore, persistence } from '../../../src/engine/persistence/index.js'
import {
  after,
  component,
  entity,
  event,
  game,
  increment,
  ref,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { root } from './process.js'
import { project } from './sessions.js'

const label = ['--server-id', 'stageTwo']
const config = ['-f', 'network.json', '--peer', 'Ada']
const restore = [...config, '--save', 'saved.json', ...label]
async function fixture(t: TestContext) {
  const base = await project(t)
  const data = async (name: string) => readFile(root + 'packages/cli/examples/lift.' + name, 'utf8')
  const spec = parse(await data('network.yaml'))
  const plan = compileNetwork(spec)
  const saves = compilePersistence(persistence('lift.access', 1), memoryStore())
  const host = plan.server('stageOne', { inputs: JSON.parse(await data('replay.json')) })
  try {
    assert.ok(host.send('switch', 1, 'Lift').ok)
    assert.ok(host.advanceTo(0.05).ok)
    assert.ok((await saves.save('base', host)).ok)
  } finally {
    host.dispose()
  }
  const result = await saves.load('base')
  assert.ok(result.ok)
  const saved = JSON.stringify(result.value)
  await writeFile(join(base.dir, 'saved.json'), saved)
  await writeFile(join(base.dir, 'network.json'), JSON.stringify(spec))
  return { ...base, plan, saved, snapshot: result.value.snapshot }
}

test('a resumed network uses a new server identity, original replay cursor and fresh peer state', async (t) => {
  const { call, dir, plan, snapshot, saved, flags } = await fixture(t)
  const resumed = plan.resume('stageTwo', snapshot)
  assert.ok(resumed.ok)
  const host = resumed.value
  try {
    const packet = host.join('Ada')
    assert.ok(packet.ok)
    const args = ['inspect', 'network', ...restore]
    const result = call([...args, '--request-id', 'day2'])
    assert.deepEqual(result.value, packet.value)
    assert.equal(result.value.session, 'stageTwo')
    assert.equal(result.value.tick, 50000)
    assert.equal(result.value.processed, 0)
    assert.equal(result.value.epoch, 1)
    assert.deepEqual(
      result.value.fields.map((f: { value: number }) => f.value),
      [5, 1],
    )
    const registry = createRegistry()
    const { command } = parseArgv([...args, ...flags], registry, 'day2')
    assert.deepEqual(await execute(command, localEnvironment(dir), registry), result)
    const guest = call(
      [
        'inspect',
        'network',
        '-f',
        'network.json',
        '--peer',
        'Bo',
        '--save',
        '-',
        ...label,
        '--at',
        '100ms',
      ],
      0,
      saved,
    ).value
    assert.equal(guest.fields.length, 1)
    assert.equal(guest.fields[0].value, 10.01)
    assert.doesNotMatch(JSON.stringify(guest), /count|fuel|switch|game|snapshot\.inputs/)
    await writeFile(
      join(dir, 'steps.json'),
      JSON.stringify([
        { kind: 'send', at: '50ms', field: 'Lift.count', value: 1, repeat: 2 },
        { kind: 'reconnect', at: '100ms' },
      ]),
    )
    const view = call(['replay', 'network', ...restore, '--actions', 'steps.json']).value
    assert.deepEqual(view.values, { 'Lift.count': 2, 'Lift.x': 10.01 })
    assert.equal(view.steps[0].sequence, 1)
    assert.equal(view.processed, 1)
    assert.equal(view.epoch, 2)
    assert.equal(await readFile(join(dir, 'saved.json'), 'utf8'), saved)
  } finally {
    host.dispose()
  }
})
test('ambiguous sources, rewinding, mismatched games and backdated actions are rejected', async (t) => {
  const { call, dir, saved } = await fixture(t)
  const bad = ['inspect', 'network', ...restore]
  for (const extra of [
    ['--seed', '0'],
    ['--replay', 'unread.json'],
  ]) {
    assert.equal(call([...bad, ...extra], 1).error.code, 'input.conflict')
  }
  assert.equal(
    call(['inspect', 'network', ...config, '--save', 'saved.json'], 1).error.code,
    'input.required',
  )
  assert.equal(
    call(['inspect', 'network', '--stdin', '--peer', 'Ada', '--save', '-', ...label], 1, saved).error
      .code,
    'input.conflict',
  )
  assert.equal(call([...bad, '--at', '49ms'], 1).error.code, 'runtime.time')
  await writeFile(join(dir, 'past.json'), JSON.stringify([{ kind: 'sync', at: '1ms' }]))
  const earlier = call(['replay', 'network', ...restore, '--actions', 'past.json'], 1)
  assert.equal(earlier.error.code, 'runtime.time')
  assert.equal(earlier.locations[0].file, 'past.json')
  assert.deepEqual(earlier.locations[0].source, [0, 'at'])
  const other = JSON.parse(saved)
  other.snapshot.game.entities[0].components[0].initial = 123
  await writeFile(join(dir, 'saved.json'), JSON.stringify(other))
  const rejected = call(bad, 1)
  assert.equal(rejected.error.code, 'snapshot.plan')
  assert.deepEqual(rejected.error.path, ['game'])
  assert.deepEqual(rejected.locations[0].path, ['game'])
  assert.equal(rejected.locations[0].file, 'saved.json')
  assert.deepEqual(rejected.locations[0].source, ['snapshot', 'game'])
})
test('a delayed game effect survives restoring the authority exactly once', async (t) => {
  const { dir, call } = await project(t)
  const stock = ref('Station', 'stock')
  const plan = compileNetwork(
    network(
      game(
        entity(
          'Station',
          component('stock', 9),
          when(event('dispatch'), after(seconds(2), increment('stock', 1))),
        ),
      ),
      replicate(stock, serverOnly(), visibleTo('Ada')),
    ),
  )
  const saves = compilePersistence(persistence('station', 1), memoryStore())
  const host = plan.server('stageOne')
  try {
    assert.ok(host.send('dispatch', 1, 'Station').ok)
    assert.ok(host.advanceTo(1).ok)
    assert.ok((await saves.save('base', host)).ok)
  } finally {
    host.dispose()
  }
  const record = await saves.load('base')
  assert.ok(record.ok)
  await writeFile(join(dir, 'saved.json'), JSON.stringify(record.value))
  await writeFile(join(dir, 'network.json'), JSON.stringify(plan.ir))
  for (const [at, expected] of [
    ['1s', 9],
    ['2s', 10],
    ['5s', 10],
  ] as const) {
    const view = call(['replay', 'network', ...restore, '--at', at]).value
    assert.deepEqual(view.values, { 'Station.stock': expected })
  }
})

test('a trusted network host can publish a portable checkpoint after actual peer actions', async (t) => {
  const { dir, call, plan } = await fixture(t)
  await writeFile(join(dir, 'policy.json'), JSON.stringify(persistence('lift.access', 1)))
  await writeFile(
    join(dir, 'replay.json'),
    await readFile(root + 'packages/cli/examples/lift.replay.json'),
  )
  await writeFile(
    join(dir, 'actions.yaml'),
    await readFile(root + 'packages/cli/examples/lift.peer.yaml'),
  )
  const base = ['create', 'save', 'day', '-f', 'policy.json']
  const args = [
    ...base,
    '--network',
    'network.json',
    '--replay',
    'replay.json',
    '--server-id',
    'dayOne',
    '--at',
    '51ms',
  ]
  const steps = ['--actions', 'actions.yaml', '--peer', 'Ada']
  const output = call([...args, ...steps, '--read-only']).value
  assert.equal(output.snapshot.tick, 51000)
  assert.equal(output.snapshot.cursor, 1)
  const resumed = plan.resume('dayTwo', output.snapshot)
  assert.ok(resumed.ok)
  try {
    assert.equal(resumed.value.read(ref('Lift', 'count')), 1)
  } finally {
    resumed.value.dispose()
  }
  const report = call(
    ['inspect', 'network', ...config, '--save', '-', '--server-id', 'dayTwo', '--at', '100ms'],
    0,
    JSON.stringify(output),
  ).value
  assert.deepEqual(
    report.fields.map((f: { value: number }) => f.value),
    [10.01, 1],
  )
  assert.equal(report.processed, 0)
  assert.equal(call([...args, '--session', 'summit'], 1).error.code, 'input.conflict')
  assert.equal(call([...args, '--peer', 'Ada'], 1).error.code, 'input.required')
  assert.equal(call([...args, '--actions', 'actions.yaml'], 1).error.code, 'input.required')
  assert.equal(call([...base, '--session', 'summit', '--seed', '123'], 1).error.code, 'input.conflict')
  assert.equal(
    call(['create', 'save', 'day', '--stdin', '--network', '-'], 1).error.code,
    'input.conflict',
  )
  const noPeer = call(args).value
  assert.equal(noPeer.snapshot.tick, 51000)
  assert.notDeepEqual(noPeer.snapshot, output.snapshot)
})
