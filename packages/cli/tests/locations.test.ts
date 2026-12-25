import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import type { Diagnostic } from '../../../src/engine/authoring.js'
import {
  at,
  seconds,
  component,
  entity,
  event,
  fail,
  game,
  onError,
  recover,
  reject,
  when,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

test('concurrent SDK executions do not reuse the last file or the previous invocation’s trace', async () => {
  const registry = createRegistry()
  const policy = 'packages/cli/examples/beacon.behavior.yaml'
  const invalid = (await readFile(root + policy, 'utf8')).replace('command: touch', 'command: missing')
  const domain = 'packages/cli/examples/beacon.domain.yaml'
  const cases = [
    { name: 'crew.yaml', raw: twins, args: ['compile', 'game'] },
    { name: 'policy.yaml', raw: invalid, args: ['validate', 'behavior', '--domain', domain] },
    { name: 'task.json', raw: '{"id":"🚀","id":"hill"}', args: ['validate', 'task'] },
  ]
  await Promise.all(
    cases.map(async ({ name, raw, args }) => {
      const cmd = parseArgv([...args, '-f', name], registry, name).command
      const env = localEnvironment(root)
      const result = await execute(
        cmd,
        { ...env, project: '.', read: async (file) => (file === name ? raw : env.read(file)) },
        registry,
      )
      if (result.ok) assert.fail('expected input failure')
      assert.ok(result.locations?.length)
      assert.ok(result.locations.every((entry) => entry.file === name))
      if (name === 'task.json') assert.equal(fragments(raw, [...result.locations])[0], '"id"')
      if (name === 'policy.yaml') assert.ok(fragments(raw, [...result.locations])[0].includes('missing'))
    }),
  )
})

const twins =
  '# ⛰️ 대원\r\nversion: 1\r\ncompose:\r\n  - use: traveller\r\n    options: {id: Jun, heat: 40, pace: 5}\r\n  - use: traveller\r\n    options: {id: Jun, heat: 50, pace: 6}\r\n'
const fragments = (text: string, locations: Diagnostic[]) =>
  locations.map(({ start, end }) => text.slice(start.offset, end.offset))
function reference(file: string, ...flags: string[]) {
  const result = processRun([file, ...flags], '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 1, result.stdout)
  assert.equal(result.stderr, '')
  return JSON.parse(result.stdout)
}
function relativeTo(files: Diagnostic[], dir: string) {
  return files.map((entry) => ({ ...entry, file: entry.file?.slice(dir.length + 1) }))
}

test('world validation, replay and test identify the right nested document without changing it', async (t) => {
  const { dir, call } = await project(t)
  const path = join(dir, 'world.json')
  const base = JSON.parse(await readFile(root + 'examples/studio/worlds/01-boreal.json', 'utf8'))
  const nested = game(entity('Radio', component('battery', 5), when(at(seconds(1)), fail('radio.dark'))))
  const text = JSON.stringify({ ...base, simulation: { game: nested, bindings: [] } }, null, 2)
  await writeFile(path, text)
  for (const verb of ['simulate', 'test']) {
    const result = call([verb, 'world', '-f', 'world.json', '--at', '1s'], 1)
    assert.equal(result.error.code, 'radio.dark')
    assert.deepEqual(result.locations[0].source.slice(0, 3), ['simulation', 'game', 'entities'])
    assert.equal(JSON.parse(fragments(text, result.locations)[0]).code, 'radio.dark')
  }
  const replay = '[{"at":0,"event":"missing"},{"at":1,"event":"offline"}]'
  await writeFile(join(dir, 'events.json'), replay)
  const bad = call(['simulate', 'world', '-f', 'world.json', '--replay', 'events.json'], 1)
  assert.equal(bad.locations[0].file, 'events.json', JSON.stringify(bad))
  assert.deepEqual(bad.error.path, ['simulation', 'inputs', 0])
  assert.deepEqual(
    bad.locations.map((entry: Diagnostic) => [entry.path, entry.source, entry.match]),
    [
      [['simulation', 'inputs', 0], [0], 'exact'],
      [['simulation', 'inputs', 1], [1], 'exact'],
    ],
  )
  assert.deepEqual(
    fragments(replay, bad.locations).map((text) => JSON.parse(text).event),
    ['missing', 'offline'],
  )
  assert.equal(await readFile(path, 'utf8'), text)
  base.architecture.features.find((f: { id: string }) => f.id === 'east-guard').height = -50
  const original = JSON.stringify(base, null, 2)
  await writeFile(path, original)
  for (const verb of ['validate', 'compile', 'simulate', 'run', 'test']) {
    const failed = call([verb, 'world', '-f', 'world.json'], 1)
    assert.deepEqual(fragments(original, failed.locations), ['-50'])
  }
  assert.equal(await readFile(path, 'utf8'), original)
})

test('a catalog-generated conflict preserves the query and the zero-based row within that query', async (t) => {
  const { call, dir } = await project(t)
  const scenario = (await readFile(root + 'works/expedition.scenario.yaml', 'utf8')).replace(
    '  - use: crosswind',
    '  - use: traveller\n    from: {select: {kind: all, collection: travellers}, follow: []}\n  - use: crosswind',
  )
  const path = join(dir, 'hike.yaml')
  const bundle = join(dir, 'catalog.json')
  await writeFile(path, scenario)
  await writeFile(bundle, await readFile(root + 'works/data/catalog.json'))
  const expected = reference(path, '--data=' + bundle)
  const result = call(['compile', 'scenario', '-f', 'hike.yaml', '--data', 'catalog.json'], 1)
  assert.deepEqual(result.error, expected.error)
  assert.deepEqual(result.locations, relativeTo(expected.locations, dir))
  assert.deepEqual(result.locations[0].source, ['compose', 1, 'from'])
  assert.deepEqual(result.locations[0].origin, ['compose', 1, 'from', 0])
  assert.match(fragments(scenario, result.locations)[0], /travellers/)
})

test('a generated entity failure selects the originating feature call in CRLF YAML', async (t) => {
  const { dir, flags, call } = await project(t)
  const source = join(dir, 'crew.yaml')
  await writeFile(source, twins)
  const args = ['validate', 'game', '-f', 'crew.yaml']
  const actual = call(args, 1)
  const expected = reference(source)
  assert.deepEqual(actual.error, expected.error)
  assert.deepEqual(actual.locations, relativeTo(expected.locations, dir))
  assert.equal(actual.locations[0].match, 'generated')
  assert.deepEqual(fragments(twins, actual.locations), ['{id: Jun, heat: 50, pace: 6}'])
  const plain = processRun([...args, ...flags])
  assert.equal(plain.status, 1)
  assert.equal(plain.stdout, '')
  assert.match(plain.stderr, /crew\.yaml:7:14/)
  const summary = call(['explain', 'error', '--stdin'], 0, JSON.stringify(actual))
  assert.deepEqual(summary.value.locations, actual.locations)
  assert.deepEqual(call(['validate', 'error', '--stdin'], 0, JSON.stringify(actual)).value, {
    valid: true,
    code: actual.error.code,
  })
  const invalid = twins.replace('heat: 50, pace: 6', 'heat: 101, pace: -1')
  const errors = cli(['compile', 'game', '--stdin'], 1, invalid)
  assert.deepEqual(fragments(invalid, errors.locations), ['101', '-1'])
  assert.ok(errors.locations.every((item: Diagnostic) => item.file === '-' && item.match === 'exact'))
})

test('auxiliary JSON syntax, schema and binding errors point into the replay, not the input game', async (t) => {
  const { call, dir } = await project(t)
  const docs = [
    '\uFEFF[{"at":0,"event":}]',
    '[{"at":-4,"event":"missing"}]',
    '[{"at":0,"event":"missing"}]',
  ]
  for (const [index, text] of docs.entries()) {
    const file = join(dir, 'inputs.json')
    await writeFile(file, text)
    const value = call(['replay', 'game', '-f', 'game.yaml', '--replay', 'inputs.json'], 1)
    const expected = reference(join(dir, 'game.yaml'), '--replay=' + file)
    assert.deepEqual(value.locations, relativeTo(expected.locations, dir))
    if (!index) {
      assert.equal(value.error.code, 'input.syntax')
      assert.deepEqual(value.error.path, ['arguments', 'replay'])
      assert.deepEqual(value.error.cause, expected.error)
    } else assert.deepEqual(value.error, expected.error)
    assert.equal(fragments(text, value.locations)[0], ['}', '-4', '{"at":0,"event":"missing"}'][index])
  }
  assert.equal(call(['inspect', 'entity', 'Absent', '-f', 'game.yaml'], 1).locations, undefined)
})

test('nested runtime causes point back to the game after a separate replay was read', async (t) => {
  const { call, dir } = await project(t)
  const gameDoc = game(
    entity(
      'Summit',
      component('lamps', 1),
      when(event('light'), recover(reject('oil.empty'), onError('oil.empty', fail('wick.torn')))),
    ),
  )
  const text = JSON.stringify(gameDoc, null, 2)
  const file = join(dir, 'hut.json')
  const replay = join(dir, 'events.json')
  await writeFile(file, text)
  await writeFile(replay, '[{"at":1,"event":"light"}]')
  const expected = reference(file, '--replay=' + replay, '--trace')
  const actual = call(['simulate', 'game', '-f', 'hut.json', '--replay', 'events.json', '--trace'], 1)
  assert.deepEqual(actual.error, expected.error)
  assert.deepEqual(actual.locations, relativeTo(expected.locations, dir))
  assert.deepEqual(
    fragments(text, actual.locations).map((s) => JSON.parse(s).code),
    ['wick.torn', 'oil.empty'],
  )
  assert.equal(actual.locations[1].parent, 0)
  assert.deepEqual(actual.observed.diagnostics, expected.diagnostics)
  assert.deepEqual(
    actual.observed.diagnosticLocations,
    expected.diagnosticLocations?.map((entries: Diagnostic[]) => relativeTo(entries, dir)),
  )
})
