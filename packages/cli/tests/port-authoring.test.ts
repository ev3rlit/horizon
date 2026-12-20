import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  bounds,
  component,
  derive,
  entity,
  frequency,
  game,
  ref,
  when,
  emit,
  event,
  rule,
  seconds,
} from '../../../src/engine/composition/index.js'
import {
  cadence,
  expose,
  inlet,
  signal,
  requiresPorts,
  atTick,
} from '../../../src/engine/signals/index.js'
import { normalized, range } from '../../../src/engine/units/index.js'
import { project } from './sessions.js'
import { cli, processRun } from './process.js'

const json = (doc: unknown) => JSON.stringify(doc, null, 2)
const pilot = entity('Pilot', component('tension', 0.5, bounds(0, 1)), derive('lamp', ref('tension')))
const clock = cadence('physics', frequency(3, seconds(0.5)))
const tension = ref('Pilot', 'tension')
const source = signal(tension, normalized(), clock)
const target = inlet(tension, normalized(), clock)
const dial = signal(ref('Pilot', 'lamp'), normalized(), 'controller', 'panel')
const reader = rule('show', when(event('status'), emit('gauge', tension)))
const attach = ['attach', 'port', '-f', 'pilot.yaml', '--with', '-']
const terminal = [
  'create',
  'port',
  'Pilot.tension',
  '--cadence',
  'physics',
  '--frequency',
  '3',
  '--window',
  '500ms',
  '--stdin',
]
test('create an endpoint on an explicit clock and expose it with the same entity and rule contracts as the public SDK', async (t) => {
  const { call, dir, flags } = await project(t)
  const yaml = stringify(pilot)
  await writeFile(join(dir, 'pilot.yaml'), yaml)
  await writeFile(join(dir, 'status.json'), json(reader))
  const input = cli([...terminal, '--direction', 'input'], 0, json(normalized())).value
  const output = cli([...terminal, '--direction', 'output'], 0, json(normalized())).value
  assert.deepEqual(output, source)
  assert.deepEqual(input, target)
  const lamp = cli(
    [
      'create',
      'port',
      'Pilot.lamp',
      '--cadence',
      'controller',
      '--space',
      'panel',
      '--direction',
      'output',
      '--stdin',
    ],
    0,
    json(normalized()),
  ).value
  assert.deepEqual(lamp, dial)
  const result = processRun(
    [...attach, ...flags, '--read-only', '--pass-through'],
    json([output, input, lamp]),
  )
  assert.equal(result.status, 0, result.stderr + result.stdout)
  const updated = expose(pilot, source, target, dial)
  assert.deepEqual(JSON.parse(result.stdout), updated)
  const withRule = call(
    ['attach', 'port', '-f', 'status.json', '--with', '-'],
    0,
    json([output, output]),
  ).value
  assert.deepEqual(withRule, requiresPorts(reader, source))
  assert.equal(withRule.ports?.length, 1)
  await writeFile(join(dir, 'required.json'), json(withRule))
  const extendRule = ['attach', 'port', '-f', 'required.json', '--with', '-']
  const narrowed = call(extendRule, 1, json(signal(tension, range('normalized', 0, 0.75), clock)))
  assert.equal(narrowed.error.code, 'signal.contract')
  assert.deepEqual(narrowed.error.path, ['ports', 1, 'range', 'max'])
  assert.deepEqual(narrowed.locations[0].source, ['source', 'range', 'max'])
  const transformed = call(extendRule, 1, json(atTick(clock, source)))
  assert.equal(transformed.error.code, 'signal.transformed')
  assert.deepEqual(transformed.error.path, ['ports', 0, 'steps'])
  assert.deepEqual(transformed.locations[0].source, ['steps'])
  assert.deepEqual(
    call(['get', 'ports', '--stdin'], 0, json(game(updated))).value.items.map(
      (row: { contract: unknown }) => row.contract,
    ),
    updated.components.map((c) => c.port),
  )
  const linked = game(entity('Pilot', updated, withRule))
  assert.equal(
    call(['inspect', 'port', 'Pilot.tension', '--stdin'], 0, json(linked)).value.uses[0].rule,
    'Pilot#show',
  )
  const failure = call(['validate', 'game', '--stdin'], 1, json(game(entity('Pilot', pilot, withRule))))
  assert.equal(failure.error.code, 'signal.unpublished')
  assert.equal(await readFile(join(dir, 'pilot.yaml'), 'utf8'), yaml)
})
test('a named clock may drive an output but cannot replace an inlet cadence', () => {
  const args = ['create', 'port', 'Pilot.tension', '--cadence', 'controller', '--stdin']
  for (const [extra, code] of [
    [['--direction', 'input'], 'input.required'],
    [['--direction', 'output', '--window', '500ms'], 'input.conflict'],
    [['--direction', 'output', '--frequency', '0'], 'schema.invalid'],
    [['--direction', 'both'], 'schema.invalid'],
  ] as const)
    assert.equal(cli([...args, ...extra], 1, json(normalized())).error.code, code)
  for (const id of ['Pilot', 'Pilot..level', 'Pilot.tension.']) {
    const { error } = cli(
      [...terminal.map((v) => (v === 'Pilot.tension' ? id : v)), '--direction', 'output'],
      1,
      json(normalized()),
    )
    assert.equal(error.code, 'schema.invalid')
    assert.deepEqual(error.path, ['resource', 'id'])
  }
  assert.equal(cli(['attach', 'port', '--stdin', '--with', '-'], 1).error.code, 'input.conflict')
})
test('compiler port issues keep their paths and point to the correct source across grouped and single declarations', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'pilot.yaml'), stringify(pilot))
  for (const [ports, code, sourcePath] of [
    [signal(ref('Other', 'tension'), normalized(), clock), 'signal.reference', ['source', 'ref']],
    [[source, inlet(ref('Pilot', 'lamp'), normalized(), clock)], 'signal.readOnly', [1, 'ref']],
    [
      [source, signal(tension, range('normalized', 0.2, 1), clock)],
      'signal.contract',
      [1, 'source', 'range', 'min'],
    ],
    [atTick(clock, source), 'signal.transformed', ['steps']],
    [signal(tension, range('normalized', 0, 2), clock), 'unit.normalized', ['source', 'range', 'max']],
    [signal(tension, range('m', 0, 2), clock), 'signal.bounds', ['source', 'range']],
  ] as const) {
    const body = stringify(ports, { aliasDuplicateObjects: false })
    const result = call(attach, 1, body)
    assert.equal(result.error.code, code, JSON.stringify(result.error))
    assert.equal(result.locations[0].file, '-')
    assert.deepEqual(result.locations[0].source, sourcePath)
  }
  const invalidInitial = call(attach, 1, json(signal(tension, range('normalized', 0.6, 1), clock)))
  assert.equal(invalidInitial.error.code, 'unit.outOfRange')
  assert.equal(invalidInitial.locations[0].file, 'pilot.yaml')
  assert.deepEqual(invalidInitial.locations[0].source, ['components', 0, 'initial'])
  assert.deepEqual(parse(await readFile(join(dir, 'pilot.yaml'), 'utf8')), pilot)
})
