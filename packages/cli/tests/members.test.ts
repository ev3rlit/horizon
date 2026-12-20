import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import {
  compileGame,
  component,
  dynamic,
  entity,
  frequency,
  game,
  increment,
  matching,
  rule,
  spawn,
  system,
  when,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project, pin } from './sessions.js'
import { cli, processRun, root, expedition } from './process.js'

const path = 'packages/cli/examples/survey.game.yaml'
const plan = compileGame(parse(readFileSync(root + path, 'utf8')))
const west = plan.ir.entities[0]
const shutter = plan.ir.systems[0]
const wire = plan.graph.rules.find((x) => x.id === 'Shutter/West#shoot')!
const subject = ['-f', path]
const json = JSON.stringify

test('inspect the system, component and bound rule catalogs in declaration order, with stable filters and pages', () => {
  const systems = cli(['get', 'systems', ...subject]).value
  assert.deepEqual(systems, {
    matched: 1,
    items: [{ id: 'Shutter', query: ['frames', 'ready'], rules: 1, matches: 1, allowEmpty: false }],
  })
  assert.deepEqual(cli(['get', 'systems', ...subject, '--entity', 'East']).value, {
    matched: 0,
    items: [],
  })
  const components = cli([
    'get',
    'components',
    ...subject,
    '--entity',
    'West',
    '--offset',
    '1',
    '--limit',
    '2',
  ]).value
  assert.equal(components.matched, 4)
  assert.deepEqual(
    components.items.map((item: { id: string }) => item.id),
    ['West.ready', 'West.samples'],
  )
  assert.deepEqual(components.items[0].path, ['entities', 0, 'components', 1])
  const rows = cli(['get', 'rules', ...subject, '--system', 'Shutter']).value
  assert.equal(rows.matched, 1)
  assert.deepEqual(rows.items, [
    { id: wire.id, entity: wire.entity, system: 'Shutter', path: wire.path, trigger: wire.trigger },
  ])
  const filtered = cli(['get', 'rules', ...subject, '--system', 'Shutter', '--entity', 'East']).value
  assert.deepEqual(filtered, { matched: 0, items: [] })
  const rules = cli(['get', 'rules', ...subject, '--limit', '1', '--offset', '1']).value
  assert.equal(rules.matched, plan.graph.rules.length)
  assert.equal(rules.items[0].id, plan.graph.rules[1].id)
  assert.equal(rules.items[0].system, undefined)
  assert.deepEqual(cli(['explain', 'rule', wire.id, ...subject]).value, { ...wire, system: 'Shutter' })
})
test('export pure member declarations, including anonymous and system rules, without executing a game or leaking a handler address', async () => {
  const registry = createRegistry()
  const visits: string[] = []
  const env = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async (file: string) => {
      visits.push(file)
      return json(plan.ir)
    },
  }
  const cases = [
    ['entity', 'West', west],
    ['component', 'West.frames', west.components[0]],
    ['system', 'Shutter', shutter],
    ['rule', wire.id, shutter.rules[0]],
    ['rule', plan.graph.rules[0].id, west.rules[0]],
  ] as const
  for (const [kind, id, expected] of cases) {
    const args = ['export', kind, id, ...subject, '--pass-through', '--read-only']
    const output = processRun(args)
    assert.equal(output.status, 0, output.stderr + output.stdout)
    assert.equal(output.stderr, '')
    assert.deepEqual(JSON.parse(output.stdout), expected)
    const response = await execute(parseArgv(args, registry, 'select').command, env, registry)
    assert.ok(response.ok)
    assert.deepEqual(response.value, expected)
  }
  assert.deepEqual(
    visits,
    cases.map(() => path),
  )
  const selected = cli(['export', 'rule', 'Crosswind/Scout#0', '-f', expedition]).value
  assert.equal(selected.kind, 'when')
  assert.equal(selected.id, undefined)
  const renewed = cli(
    ['create', 'system', 'Camera', '--query', '["frames"]', '--stdin'],
    0,
    json(shutter.rules[0]),
  ).value
  assert.deepEqual(renewed.rules, shutter.rules)
  const assembled = cli(['create', 'game', '--stdin'], 0, json([west, renewed])).value
  assert.equal(
    cli(['simulate', 'game', '--stdin', '--at', '1s'], 0, json(assembled)).value.state.values[
      'West.frames'
    ],
    60,
  )
})
test('a saved session exposes new and inactive bindings at one revision, while member exports stay reusable', async (t) => {
  const { dir, session, call, content, flags } = await project(t)
  const moved = rule('move', when(frequency(1), increment('distance', 1)))
  const step = dynamic(system('Walk', matching('distance'), moved))
  const source = game(step)
  const start = call(['create', 'session', 'summit', '--stdin'], 0, json(source)).value
  const empty = call(['get', 'systems', ...session]).value
  assert.equal(empty.items[0].matches, 0)
  assert.equal(empty.session.revision, start.revision)
  assert.equal(call(['get', 'rules', ...session]).value.matched, 0)
  const east = entity('East', component('distance', 7))
  const west = entity('West', component('distance', 4))
  const latest = call(
    ['apply', 'changes', ...session, '--stdin', ...pin(start.revision)],
    0,
    json([spawn(east), spawn(west)]),
  ).value
  const before = await content()
  const snapshot = call(['export', 'snapshot', ...session]).value
  const file = join(dir, 'saved.json')
  await writeFile(file, json(snapshot))
  const detail = call(['get', 'systems', ...session, '--read-only']).value
  assert.equal(detail.items[0].matches, 2)
  assert.equal(detail.session.revision, latest.revision)
  assert.deepEqual(
    call(['get', 'rules', '-f', 'saved.json']).value.items,
    call(['get', 'rules', ...session]).value.items,
  )
  const ruleId = 'Walk/West#move'
  const choices = (kind: string, prefix: string) =>
    JSON.parse(
      processRun(['complete', ...flags, '--json', '--', 'export', kind, ...session, prefix]).stdout,
    ).value
  assert.deepEqual(choices('rule', 'Walk/W'), [ruleId])
  assert.deepEqual(choices('system', 'Wa'), ['Walk'])
  assert.deepEqual(choices('component', 'West.'), ['West.distance'])
  for (const [kind, id, expected] of [
    ['rule', ruleId, moved],
    ['component', 'West.distance', west.components[0]],
    ['system', 'Walk', step],
  ] as const) {
    assert.equal(call(['explain', kind, id, ...session]).value.session.revision, latest.revision)
    assert.deepEqual(call(['export', kind, id, ...session]).value, expected)
  }
  assert.equal(await content(), before)
  call(['step', 'session', 'summit', '--at', '1s', ...pin(latest.revision)])
  assert.equal(call(['inspect', 'entity', 'West', ...session]).value.status.values.distance, 5)
  assert.equal(call(['export', 'component', 'West.distance', ...session]).value.initial, 4)
})
test('inspect linked worlds, networks, domains, compositions, scenarios and signals through the same read-only API', async () => {
  const base = 'packages/cli/examples/'
  const registry = createRegistry()
  for (const [file, id, data] of [
    [base + 'lift.network.yaml', 'Lift.fuel'],
    [base + 'shop.domain.yaml', 'Shop.sales'],
    ['works/expedition.scenario.yaml', 'Scout.speed', 'works/data/catalog.json'],
    [expedition, 'Scout.pace'],
    [base + 'gravity.signals.yaml', 'Body.gravity'],
  ]) {
    const command = parseArgv(
      ['export', 'component', id, '-f', file, ...(data ? ['--data', data] : [])],
      registry,
      'ports',
    ).command
    const calls: string[] = []
    const response = await execute(
      command,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async (path) => {
          calls.push(path)
          return readFileSync(root + path, 'utf8')
        },
      },
      registry,
    )
    assert.ok(response.ok, json(response))
    assert.deepEqual(calls, data ? [file, data] : [file])
    assert.equal((response.value as { id: string }).id, id.split('.')[1])
  }
  const template = JSON.parse(readFileSync(root + base + 'starter.world.json', 'utf8'))
  const world = json({ ...template, simulation: { game: plan.ir, bindings: [] } })
  assert.deepEqual(cli(['export', 'system', 'Shutter', '--stdin'], 0, world).value, shutter)
  assert.equal(cli(['get', 'systems', '--stdin'], 1, json(template)).error.code, 'world.simulation')
})

test('fail unknown filters and IDs before returning data, and reject conflicting sources', () => {
  for (const [args, code] of [
    [['get', 'rules', '--system', 'Ghost'], 'system.missing'],
    [['get', 'components', '--entity', 'Ghost'], 'entity.missing'],
    [['export', 'component', 'West.speed'], 'component.missing'],
    [['export', 'rule', 'Shutter/East#shoot'], 'rule.missing'],
    [['export', 'system', 'Ghost'], 'system.missing'],
    [['export', 'entity', 'Ghost'], 'entity.missing'],
    [['get', 'rules', '--limit', '0'], 'schema.invalid'],
    [['get', 'systems', '--session', 'both'], 'context.session'],
  ] as const)
    assert.equal(cli([...args, ...subject], 1).error.code, code)
})
