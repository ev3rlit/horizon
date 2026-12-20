import assert from 'node:assert/strict'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  above,
  compileGame,
  component,
  deadline,
  derive,
  emit,
  entity,
  game,
  gameTick,
  ref,
  rule,
  when,
} from '../../../src/engine/composition/index.js'
import { cli, root } from './process.js'
import { project } from './sessions.js'

const due = Number.MAX_SAFE_INTEGER - 86400e6 - 1
const tick = (n: number) => ['--tick', String(n)]
const bell = game(
  entity(
    'Bell',
    component('due', due),
    derive('now', gameTick()),
    rule('notify', when(deadline(ref('due')), emit('ring', gameTick()))),
  ),
)
const inspect = ['inspect', 'entity', 'Bell']
const timer = ['inspect', 'timer', 'Bell#notify']
const formula = ['query', 'formula', 'Bell', '--expression', 'now.json']
const predicate = ['query', 'predicate', 'Bell', '--expression', 'reached.json']
const examples = 'packages/cli/examples/'
const route = ['query', 'route', 'Drone', '--navigation', examples + 'home.navigate.yaml']

test('file and snapshot queries distinguish the last tick before a deadline from its exact execution', async (t) => {
  const { dir, call } = await project(t)
  const run = compileGame(bell).create()
  try {
    run.advanceToTick(due - 1)
    await writeFile(join(dir, 'now.json'), JSON.stringify(gameTick()))
    await writeFile(join(dir, 'reached.json'), JSON.stringify(above(gameTick(), due - 1)))
    await writeFile(join(dir, 'saved.json'), JSON.stringify(run.snapshot()))
    const file = ['-f', 'saved.json']
    const before = call([...inspect, ...file, ...tick(due - 1)]).value
    assert.equal(before.status.values.now, due - 1)
    assert.equal(before.tick, due - 1)
    assert.deepEqual(before.outputs, [])
    const pending = call(['get', 'timers', ...file, ...tick(due - 1)]).value
    assert.equal(pending.items[0].due, due)
    assert.equal(pending.tick, due - 1)
    const at = call([...inspect, '--stdin', ...tick(due)], 0, JSON.stringify(bell)).value
    assert.equal(at.status.time, before.status.time)
    assert.equal(at.tick, due)
    assert.equal(at.outputs[0].value, due)
    const expired = call([...timer, ...file, ...tick(due)]).value
    assert.equal(expired.tick, due)
    assert.equal(expired.due, null)
    const page = call(['get', 'entities', ...file, '--select', 'now', ...tick(due)]).value
    assert.equal(page.tick, due)
    assert.deepEqual(page.items, [{ id: 'Bell', values: { now: due } }])
    for (const [cmd, n, expected] of [
      [formula, due, due],
      [predicate, due - 1, false],
      [predicate, due, true],
    ] as const) {
      const result = call([...cmd, ...file, ...tick(n)]).value
      assert.equal(result.tick, n)
      assert.equal(result.value, expected)
    }
    const backward = call([...formula, ...file, ...tick(due - 2)], 1)
    assert.equal(backward.error.code, 'runtime.time')
    assert.equal(backward.observed.tick, due - 1)
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'saved.json'), 'utf8')), run.snapshot())
  } finally {
    run.dispose()
  }
})

test('a route uses the requested tick before and after a gate closes', () => {
  const schedule = JSON.stringify([{ at: 0.25, event: 'close', entity: 'Drone', value: 1 }])
  const path = [...route, '-f', examples + 'depot.domain.yaml', '--replay', '-']
  const earlier = cli([...path, ...tick(249999)], 0, schedule).value
  const closed = cli([...path, ...tick(250000)], 0, schedule).value
  assert.equal(earlier.tick, 249999)
  assert.equal(closed.tick, 250000)
  assert.deepEqual(earlier.route.waypoints, [0, 1, 3])
  assert.deepEqual(closed.route.waypoints, [0, 1, 2, 3])
  const { tick: _, ...rest } = closed
  assert.deepEqual(rest, cli([...path, '--at', '250ms'], 0, schedule).value)
})

test('reading a detached save or slot at a later tick leaves both slot and session byte-identical', async (t) => {
  const { call, dir, create, content, session } = await project(t)
  await copyFile(join(root, examples + 'expedition.persistence.yaml'), join(dir, 'policy.yaml'))
  const config = ['-f', 'policy.yaml']
  const current = call(create).value
  const saved = await content()
  call(['save', 'slot', 'night', ...config, ...session, '--session-revision', current.revision])
  const file = join(dir, '.everlight.save.northern.expedition.night.json')
  const body = await readFile(file, 'utf8')
  const view = call(['inspect', 'slot', 'night', ...config, ...tick(5500000), '--read-only']).value
  assert.equal(view.tick, 5500000)
  assert.equal(view.state.values['Scout.speed'], 3.2)
  assert.deepEqual(view, call(['inspect', 'save', '--stdin', ...tick(5500000)], 0, body).value)
  assert.equal(call(['inspect', 'slot', 'night', ...config, ...tick(4999999)], 1).observed.tick, 5000000)
  assert.equal(await content(), saved)
  assert.equal(await readFile(file, 'utf8'), body)
})

test('a session never consumes an implicit advance and mixed time inputs are refused before reading', () => {
  for (const command of [
    inspect,
    ['get', 'entities'],
    timer,
    ['get', 'timers'],
    formula,
    predicate,
    route,
  ]) {
    assert.equal(cli([...command, '--session', 'absent', ...tick(0)], 1).error.code, 'context.session')
    assert.equal(
      cli([...command, '-f', 'missing.yaml', ...tick(0), '--at', '1s'], 1).error.code,
      'input.conflict',
    )
  }
  assert.equal(cli(['explain', ...formula.slice(1), ...tick(0)], 1).error.code, 'option.unknown')
})
