import assert from 'node:assert/strict'
import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import {
  behavior,
  compileBehavior,
  compileNavigation,
  selector,
  perform,
} from '../../../src/engine/ai/index.js'
import { compileDomain } from '../../../src/engine/domains/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root } from './process.js'
import { pin, project } from './sessions.js'

const depot = 'packages/cli/examples/depot.domain.yaml'
const map = 'packages/cli/examples/home.navigate.yaml'
const stage = compileDomain(parse(await readFile(join(root, depot), 'utf8')))
const home = parse(await readFile(join(root, map), 'utf8'))
const plan = compileNavigation(home, stage, 'Drone')
const route = ['query', 'route', 'Drone']
const flight = behavior('Drone', selector(home, perform('land')))

test('the same navigation declaration can be queried, explained and composed into an executable behavior', async () => {
  const args = [...route, '--navigation', map, '-f', depot, '--request-id', 'home']
  const response = cli(args)
  const registry = createRegistry()
  assert.deepEqual(
    await execute(
      parseArgv(args, registry, 'home').command,
      { ...localEnvironment(root), project: '.' },
      registry,
    ),
    response,
  )
  const run = stage.game.create()
  try {
    const result = plan.find(run)
    assert.ok(result.ok)
    assert.deepEqual(response.value.route, result.value)
    assert.deepEqual(result.value.waypoints, [0, 1, 3])
    assert.equal(result.value.cost, 2)
  } finally {
    run.dispose()
  }
  const explanation = cli(['explain', ...args.slice(1)]).value
  assert.deepEqual(explanation.reads, plan.reads)
  assert.deepEqual(explanation.commands, plan.commands)
  assert.deepEqual(explanation.ir, plan.ir)
  const proposed = processRun([
    'compose',
    'behavior',
    'Drone',
    '--domain',
    depot,
    '-f',
    map,
    '--otherwise',
    'land',
    '--pass-through',
  ])
  assert.equal(proposed.status, 0, proposed.stderr)
  assert.deepEqual(JSON.parse(proposed.stdout), flight)
  const { decision, state } = cli(
    ['simulate', 'behavior', '--domain', depot, '--stdin'],
    0,
    proposed.stdout,
  ).value
  assert.deepEqual(decision.routes[0].route, response.value.route)
  assert.equal(state.values['Drone.at'], 1)
})

test('a closed gate changes the read-only route and each decision advances the session by one passage', async (t) => {
  const { dir, call, session, content } = await project(t)
  await copyFile(join(root, depot), join(dir, 'depot.yaml'))
  await copyFile(join(root, map), join(dir, 'home.yaml'))
  let current = call(['create', 'session', 'summit', '-f', 'depot.yaml']).value
  const run = stage.game.create()
  const agent = compileBehavior(flight, stage).connect(run)
  try {
    for (const next of ['bridge', 'bypass', 'base', 'land']) {
      if (next === 'bypass') {
        current = call([
          'send',
          'event',
          'close',
          '--entity',
          'Drone',
          ...session,
          ...pin(current.revision),
        ]).value
        run.send('close', 1, 'Drone')
      }
      const before = await content()
      const info = call([...route, '--navigation', 'home.yaml', ...session, '--read-only']).value
      assert.equal(info.session.revision, current.revision)
      const actual = plan.find(run)
      assert.ok(actual.ok)
      assert.deepEqual(info.route, actual.value)
      if (next === 'bypass')
        assert.deepEqual(info.route, {
          waypoints: [1, 2, 3],
          cost: 3,
          commands: ['bypass', 'base'],
          passages: [2, 3],
        })
      assert.equal(await content(), before)
      const expected = agent.step()
      assert.ok(expected.ok)
      current = call(
        ['run', 'behavior', '--stdin', ...session, ...pin(current.revision)],
        0,
        JSON.stringify(flight),
      ).value
      assert.deepEqual(current.decision, expected.value)
      assert.equal(current.decision.receipt.command, next)
      assert.deepEqual(current.state, run.inspect())
    }
    assert.equal(current.decision.receipt.outputs[0].name, 'arrived')
  } finally {
    run.dispose()
  }
})
test('route errors retain the blocked, negative or unknown declaration path without executing commands', () => {
  const args = [...route, '-f', depot, '--navigation', '-']
  const check = (edit: (raw: typeof home) => void) => {
    const doc = structuredClone(home)
    edit(doc)
    return cli(args, 1, JSON.stringify(doc)).error
  }
  assert.equal(
    check((n) => {
      n.map.passages[0].open = { kind: 'above', left: 0, right: 1 }
    }).code,
    'navigation.unreachable',
  )
  const negative = check((n) => {
    n.map.passages[1].cost = -1
  })
  assert.equal(negative.code, 'navigation.cost')
  assert.deepEqual(negative.path, ['map', 'passages', 1, 'cost'])
  assert.equal(
    check((n) => {
      n.to = 100
    }).code,
    'navigation.waypoint',
  )
  assert.equal(
    check((n) => {
      n.map.passages[2].command = 'ghost'
    }).code,
    'behavior.command',
  )
  assert.equal(cli([...route, '--stdin', '--navigation', '-'], 1).error.code, 'input.conflict')
})
