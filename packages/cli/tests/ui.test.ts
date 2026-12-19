import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { Screen } from '../../../src/engine/ui/index.js'
import { defineWorld } from '../../../src/engine/world.js'
import { evaluate } from '../../../src/engine/time.js'
import { timeline } from '../../../src/engine/composition/index.js'
import { task, retry, timeout } from '../../../src/engine/tasks.js'
import { seconds } from '../../../src/engine/chrono/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const example = 'packages/cli/examples/summit.ui.yaml'
const tree = parse(readFileSync(root + example, 'utf8'))
const width = ['--width', '720', '--height', '480', '--scale', '1.25']
const show = ['ui', '-f', 'hud.yaml', '--world', 'world.json', ...width]
function item(items: { id?: string }[], id: string) {
  return items.find((item) => item.id === id) as {
    rect: { x: number; y: number }
    text?: string
    ratio?: number
  }
}
test('render-independent UI inspection binds the world frame and committed game values through Screen', async (t) => {
  const { dir, call } = await project(t)
  await copyFile(root + example, join(dir, 'hud.yaml'))
  await copyFile(root + 'packages/cli/examples/summit.ui-actions.yaml', join(dir, 'inputs.yaml'))
  call(['create', 'project', 'peak', '--with', 'game.yaml', '--replay', 'inputs.json'])
  const world = defineWorld(call(['compile', 'project', '-f', 'peak.project.json']).value)
  await writeFile(join(dir, 'world.json'), JSON.stringify(world))
  const simulation = timeline(world.simulation!, world.seed)
  const screen = new Screen()
  try {
    screen.resize(720, 480, 1.25)
    screen.commit(tree)
    for (const [time, ratio, speed] of [
      [5, 0.6, '4'],
      [5.5, 0.4, '3.2'],
    ] as const) {
      screen.present(evaluate(world, time, undefined, simulation), simulation.inspect(time).values)
      const result = call(['inspect', ...show, '--at', time + 's']).value
      assert.deepEqual(result.unbound, [])
      assert.equal(item(result.items, 'warmth').ratio, ratio)
      assert.equal(item(result.items, 'speed').text, speed)
      for (const { node, rect, text, ratio } of screen.items) {
        if (!node.id) continue
        const actual = item(result.items, node.id)
        assert.deepEqual(actual.rect, rect)
        assert.equal(actual.text, text)
        assert.equal(actual.ratio, ratio)
      }
    }
    const simulated = call(['simulate', ...show, '--actions', 'inputs.yaml', '--at', '5.5s']).value
    assert.equal(simulated.focused, 'map')
    assert.deepEqual(simulated.commands, ['camp.shelter', 'camp.map'])
    assert.deepEqual(simulated.handled, [true, true, true, true, false])
    const { x, y } = screen.item('rest')!.rect
    const click = [
      { kind: 'pointer', action: 'down', x: x + 1, y: y + 1 },
      { kind: 'pointer', action: 'up', x: x + 1, y: y + 1 },
    ]
    await writeFile(join(dir, 'mouse.json'), JSON.stringify(click))
    assert.deepEqual(call(['simulate', ...show, '--actions', 'mouse.json']).value.commands, [
      'camp.shelter',
    ])
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'world.json'), 'utf8')), world)
  } finally {
    screen.clear()
    simulation.dispose()
  }
})
test('a state-only session can be inspected with an explicit background, without sending inputs', async (t) => {
  const { dir, call, create, session, content } = await project(t)
  await copyFile(root + example, join(dir, 'hud.yaml'))
  await copyFile(root + 'packages/cli/examples/starter.world.json', join(dir, 'world.json'))
  const initial = call(create).value
  const before = await content()
  const result = call(['inspect', ...show, ...session]).value
  assert.equal(result.session.revision, initial.revision)
  assert.equal(item(result.items, 'speed').text, '4')
  assert.equal(result.at, 5)
  assert.equal(call(['inspect', ...show, ...session, '--at', '1s'], 1).error.code, 'context.session')
  const blank = call(['inspect', 'ui', '-f', 'hud.yaml']).value
  assert.deepEqual(blank.unbound, ['Scout.warmth', 'Scout.speed', 'environment.haze'])
  assert.equal(item(blank.items, 'speed').text, '—')
  assert.equal(await content(), before)
})
test('UI composition round trips complete panels and rejects duplicate IDs and script-like data', async (t) => {
  const { dir, call } = await project(t)
  assert.equal(cli(['validate', 'ui', '-f', example]).value.panels, 1)
  const stream = processRun(['validate', 'ui', '-f', example, '--pass-through'])
  assert.equal(stream.status, 0)
  assert.deepEqual(JSON.parse(stream.stdout), tree)
  await copyFile(root + example, join(dir, 'hud.yaml'))
  const args = ['compose', 'ui', '--stdin', '--with', 'hud.yaml']
  const extra = [{ kind: 'panel', id: 'mapLayer', children: [] }]
  assert.deepEqual(call(args, 0, JSON.stringify(extra)).value, [...extra, ...tree])
  assert.equal(call(args, 1, stream.stdout).error.code, 'schema.invalid')
  const invalid = structuredClone(tree)
  invalid[0].children[4].command = 'process.exit()'
  assert.equal(
    call(['validate', 'ui', '--stdin'], 1, JSON.stringify(invalid)).error.code,
    'schema.invalid',
  )
})
test('task policies and engine schemas match the inspector including UI, network and intent', () => {
  const valid = task('catalog.load', timeout(seconds(1)), retry(2, 'network.unavailable'))
  assert.deepEqual(cli(['validate', 'task', '--stdin'], 0, JSON.stringify(valid)).value, {
    valid: true,
    id: valid.id,
    policies: 2,
  })
  const invalid = { ...valid, policies: valid.policies.slice(1) }
  assert.deepEqual(cli(['validate', 'task', '--stdin'], 1, JSON.stringify(invalid)).error.path, [
    'policies',
  ])
  const schemas = cli(['get', 'schemas']).value
  for (const name of [
    'world',
    'game',
    'replay',
    'clock',
    'bundle',
    'query',
    'scenario',
    'error',
    'changes',
    'snapshot',
    'save',
    'persistence',
    'task',
    'domain',
    'behavior',
    'intent',
    'edit',
    'network',
    'protocol',
    'ui',
  ]) {
    assert.ok(schemas.includes(name), name)
    const engine = processRun(['--schema=' + name], '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
    assert.equal(engine.status, 0, engine.stderr)
    assert.deepEqual(cli(['get', 'schema', name]).value, JSON.parse(engine.stdout), name)
  }
})
