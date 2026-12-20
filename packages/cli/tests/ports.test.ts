import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'
import {
  bounds,
  component,
  derive,
  entity,
  frequency,
  game,
  ref,
} from '../../../src/engine/composition/index.js'
import { compileMeter, compileMotion } from '../../../src/engine/domains/index.js'
import {
  cadence,
  expose,
  inlet,
  portSchema,
  portUseSchema,
  signal,
} from '../../../src/engine/signals/index.js'
import { normalized } from '../../../src/engine/units/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'
import { fragment, invokeFragment } from './fragments.js'

const examples = 'packages/cli/examples/'
const file = examples + 'fall.scenario.yaml'
const source = readFileSync(root + file, 'utf8')
const music = compileMeter(parse(readFileSync(root + examples + 'music.meter.yaml', 'utf8')))
const stone = compileMotion(parse(readFileSync(root + examples + 'stone.motion.yaml', 'utf8')))
const path = ['-f', file]
const output = 'Music.amplitude',
  input = 'Stone.gravity'
const score = game(music.entity, stone.entity)
const expected = [
  {
    id: output,
    entity: 'Music',
    component: 'amplitude',
    path: ['entities', 1, 'components', 0, 'port'],
    contract: music.entity.components[0].port,
  },
  {
    id: input,
    entity: 'Stone',
    component: 'gravity',
    path: ['entities', 2, 'components', 2, 'port'],
    contract: stone.entity.components[2].port,
  },
]
test('enumerate only published port contracts, filtering and paging before reading values', () => {
  assert.deepEqual(cli(['get', 'ports', ...path]).value, { matched: 2, items: expected })
  assert.deepEqual(cli(['get', 'port', ...path, '--offset', '1', '--limit', '1']).value, {
    matched: 2,
    items: [expected[1]],
  })
  for (const filter of [
    ['--entity', 'Stone'],
    ['--direction', 'input'],
    ['--unit', 'm/s2'],
  ])
    assert.deepEqual(cli(['get', 'ports', ...filter, ...path]).value, {
      matched: 1,
      items: [expected[1]],
    })
  assert.deepEqual(cli(['get', 'ports', ...path, '--unit', 'N']).value, { matched: 0, items: [] })
  assert.deepEqual(cli(['get', 'schema', 'port']).value, z.toJSONSchema(portSchema, { io: 'input' }))
  assert.deepEqual(
    cli(['get', 'schema', 'port-use']).value,
    z.toJSONSchema(portUseSchema, { io: 'input' }),
  )
})
test('inspect the binding rule requirements on both the game and the terminal, including detached IR', () => {
  const rule = cli(['explain', 'rule', 'Link#physics', ...path]).value
  const links = cli(['export', 'rule', 'Link#physics', ...path]).value.ports
  assert.deepEqual(rule.ports, links)
  const lowered = JSON.stringify(cli(['compile', 'scenario', ...path]).value)
  for (const [i, row] of expected.entries()) {
    const ref = cli(['inspect', 'port', row.id, ...path]).value
    assert.deepEqual(ref, {
      ...row,
      matched: 1,
      uses: [
        {
          rule: 'Link#physics',
          path: ['entities', 0, 'rules', 0, 'ports', i],
          direction: links[i].direction,
        },
      ],
    })
    assert.deepEqual(cli(['inspect', 'port', row.id, '--stdin'], 0, lowered).value, ref)
    const raw = processRun([
      'export',
      'port',
      row.id,
      ...path,
      '--emit',
      i ? 'inlet' : 'signal',
      '--pass-through',
      '--read-only',
    ])
    assert.equal(raw.status, 0, raw.stderr + raw.stdout)
    assert.deepEqual(JSON.parse(raw.stdout), i ? stone.gravity : music.amplitude)
    assert.deepEqual(cli(['export', 'port', row.id, ...path]).value, row.contract)
  }
  assert.deepEqual(cli(['inspect', 'port', input, '--stdin'], 0, JSON.stringify(score)).value.uses, [])
})
test('both directions remain selectable, derived output clocks retain their names, hidden columns stay private', () => {
  const clock = cadence('loop', frequency(4))
  const target = inlet(ref('Dial', 'level'), normalized(), clock)
  const from = signal(target.ref, normalized(), clock)
  const next = signal(ref('Dial', 'next'), normalized(), 'encoder', 'panel')
  const dial = entity('Dial', component('level', 0.4, bounds(0, 1)), derive('next', ref('level')))
  const body = JSON.stringify(game(expose(dial, from, target, next)))
  const query = (...args: string[]) => cli([...args, '--stdin'], 0, body).value
  assert.equal(query('get', 'ports', '--direction', 'input').matched, 1)
  assert.equal(query('get', 'ports', '--direction', 'output').matched, 2)
  assert.equal(query('get', 'ports', '--direction', 'both').matched, 1)
  assert.deepEqual(query('export', 'port', 'Dial.next', '--emit', 'signal'), next)
  assert.deepEqual(query('export', 'port', 'Dial.level', '--emit', 'signal'), from)
  assert.deepEqual(query('export', 'port', 'Dial.level', '--emit', 'inlet'), target)
  assert.equal(cli(['get', 'ports', '--stdin'], 0, JSON.stringify(game(dial))).value.matched, 0)
  for (const [args, code] of [
    [['get', 'ports', '--entity', 'Missing'], 'entity.missing'],
    [['get', 'ports', '--direction', 'sideways'], 'schema.invalid'],
    [['inspect', 'port', 'Stone.height'], 'port.missing'],
    [['export', 'port', 'Stone.gravity.bad'], 'port.missing'],
    [['export', 'port', input, '--emit', 'signal'], 'port.direction'],
    [['export', 'port', output, '--emit', 'inlet'], 'port.direction'],
  ] as const)
    assert.equal(cli([...args, ...path], 1).error.code, code)
})
test('public service requires no running simulation to find or inspect contracts and reads the requested source once', async () => {
  const registry = createRegistry()
  const reads: string[] = []
  const env = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async (name: string) => {
      reads.push(name)
      return source
    },
  }
  const query = registry.resolve('inspect', 'ports').resource.identifiers!
  assert.deepEqual(await query({ registry, env, file }), [output, input])
  assert.deepEqual(reads, [file])
  const command = parseArgv(['get', 'ports', ...path], registry, 'test').command
  const report = await execute(command, env, registry)
  assert.ok(report.ok)
  assert.deepEqual(report.value, { matched: 2, items: expected })
  assert.deepEqual(reads, [file, file])
})
test('snapshot and selected session provide the same ports without advancing or inferring the session', async (t) => {
  const { call, session, content } = await project(t)
  const start = call(['create', 'session', 'summit', '--stdin', '--at', '500ms'], 0, source).value
  const before = await content()
  const page = call(['get', 'ports', ...session]).value
  assert.equal(page.session.revision, start.revision)
  assert.deepEqual(page.items, expected)
  const report = call(['inspect', 'port', input, ...session]).value
  assert.equal(report.session.revision, start.revision)
  const snapshot = call(['export', 'snapshot', ...session]).value
  const { session: _, ...detached } = report
  assert.deepEqual(
    call(['inspect', 'port', input, '--stdin'], 0, JSON.stringify(snapshot)).value,
    detached,
  )
  assert.deepEqual(call(['export', 'port', input, ...session, '--emit', 'inlet']).value, stone.gravity)
  assert.equal(call(['get', 'ports', ...session, '-f', 'game.yaml'], 1).error.code, 'context.session')
  assert.equal(await content(), before)
})

test('typed scalar ports keep their source index alongside structured fields and tags', async () => {
  const probe = entity(
    'Probe',
    component('Health', { type: 'struct', fields: { current: { type: 'number', default: 5 } } }),
    component('Ready', { type: 'tag' }),
    component('ratio', { type: 'number', default: 0.5, min: 0, max: 1 }),
  )
  const clock = cadence('loop', frequency(4))
  const port = signal(ref('Probe', 'ratio'), normalized(), clock)
  const attach = ['attach', 'port', '-f', 'probe.json', '--with', '-']
  const exposed = expose(probe, port)
  const input = { 'probe.json': probe, '-': port }
  assert.deepEqual(await fragment(attach, input), exposed)
  const doc = game(exposed)
  const rows = await fragment(['get', 'ports', '--stdin'], { '-': doc })
  assert.deepEqual(rows, {
    matched: 1,
    items: [
      {
        id: 'Probe.ratio',
        entity: 'Probe',
        component: 'ratio',
        contract: exposed.components[2].port,
        path: ['entities', 0, 'components', 2, 'port'],
      },
    ],
  })
  assert.deepEqual(
    await fragment(['export', 'port', 'Probe.ratio', '--emit', 'signal', '--stdin'], { '-': doc }),
    port,
  )
  for (const name of ['Health', 'Ready']) {
    const invalid = await invokeFragment(attach, {
      ...input,
      '-': signal(ref('Probe', name), normalized(), clock),
    })
    assert.ok(!invalid.ok)
    assert.equal(invalid.error.code, 'signal.reference')
    assert.deepEqual(invalid.locations?.[0].source, ['source', 'ref'])
  }
})
