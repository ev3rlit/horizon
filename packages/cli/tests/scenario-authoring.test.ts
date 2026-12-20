import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile, readFile, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { compileScenario, scenarioResult, cueAt, sourceSchema } from '../../../src/engine/scenario.js'
import { gameFeatures } from '../../../works/library.js'
import { openCatalogs } from '../../../src/engine/game-data/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'
import { unwrap, createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'

const template = (file: string) => parse(readFileSync(root + file, 'utf8'))
const examples = 'packages/cli/examples/'
const fall = template(examples + 'fall.scenario.yaml')
const [music, stone] = fall.compose
const cue = fall.inputs[0]
const clock = fall.clock
const json = (doc: unknown) => JSON.stringify(doc, null, 2)
const yaml = (doc: unknown) => stringify(doc, { aliasDuplicateObjects: false })
const create = ['create', 'scenario', '--clock', 'clock.json', '--stdin']
const add = ['compose', 'scenario', '-f', 'story.yaml', '--with', '-']
test('author a complete calendar fall from independent features, wiring and a timed input without invoking the simulation', async (t) => {
  const { dir, call, flags } = await project(t)
  await writeFile(join(dir, 'clock.json'), json(clock))
  const audio = cli(['compile', 'meter', '-f', examples + 'music.meter.yaml', '--emit', 'feature']).value
  const motion = cli([
    'compile',
    'motion',
    '-f',
    examples + 'stone.motion.yaml',
    '--emit',
    'feature',
  ]).value
  assert.deepEqual(audio, music)
  assert.deepEqual(motion, stone)
  const signal = cli([
    'create',
    'cue',
    '--at',
    cue.at,
    '--entity',
    'Music',
    '--event',
    'amplitudeSample',
    '--value',
    JSON.stringify(cue.value),
  ]).value
  assert.deepEqual(signal, cueAt(cue.at, 'amplitudeSample', cue.value, 'Music'))
  const original = call(create, 0, json(audio)).value
  const file = join(dir, 'story.yaml')
  await writeFile(file, yaml(original))
  const raw = processRun(
    [...add, ...flags, '--read-only', '--pass-through'],
    yaml([motion, fall.wiring, signal]),
  )
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  const story = JSON.parse(raw.stdout)
  assert.deepEqual(story, fall)
  assert.deepEqual(story, unwrap(scenarioResult({ clock }, music, stone, fall.wiring, cue)))
  assert.deepEqual(call(create, 0, json([signal, audio, fall.wiring, motion])).value, story)
  assert.deepEqual(
    call(['compile', 'scenario', '--stdin'], 0, raw.stdout).value,
    compileScenario(fall, { features: gameFeatures }).ir,
  )
  assert.equal(
    call(['replay', 'scenario', '--stdin', '--at', '1s'], 0, raw.stdout).value.state.values[
      'Stone.height'
    ],
    97.875,
  )
  assert.equal(await readFile(file, 'utf8'), yaml(original))
})
test('calendar cues preserve author order at equal ticks and retain the original spellings until compilation', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'clock.json'), json(clock))
  const at = (time: string, level: number) =>
    call([
      'create',
      'cue',
      '--event',
      'amplitudeSample',
      '--entity',
      'Music',
      '--at',
      time,
      '--value',
      JSON.stringify({ level }),
    ]).value
  const inputs = [at('1s', 0.1), at('500ms', 0.2), at('0.5', 0.3), at(cue.at, 0.4)]
  const doc = call([...create, '--seed', '13761'], 0, json([music, ...inputs])).value
  assert.equal(doc.seed, 13761)
  assert.deepEqual(
    doc.inputs.map((x: { at: unknown }) => x.at),
    ['1s', '500ms', 0.5, cue.at],
  )
  const run = call(['simulate', 'scenario', '--stdin', '--at', '500ms'], 0, json(doc)).value
  assert.equal(run.state.values['Music.amplitude'], 0.4)
  assert.deepEqual(
    run.inputs.map((x: { value: { level: number } }) => x.value.level),
    [0.2, 0.3, 0.4, 0.1],
  )
  const invalid = call(['create', 'cue', '--event', 'go', '--at', '2026-02-30T00:00:00Z'], 1)
  assert.equal(invalid.error.code, 'time.invalid')
  assert.deepEqual(invalid.error.path, ['arguments', 'at'])
})
test('catalog calls, ordered query results and plugin-only feature sets are resolved by the selected host', async (t) => {
  const { call, dir } = await project(t)
  const expedition = template('works/expedition.scenario.yaml')
  await copyFile(root + 'works/data/catalog.json', join(dir, 'tables.json'))
  await writeFile(join(dir, 'clock.json'), json(expedition.clock))
  const body = yaml([...expedition.compose, ...expedition.inputs])
  const options = ['--seed', String(expedition.seed), '--schema-version', '1', '--data', 'tables.json']
  const source = call([...create, ...options], 0, body).value
  assert.deepEqual(source, sourceSchema.parse(expedition))
  const linked = call(['compile', 'scenario', '--stdin', '--data', 'tables.json'], 0, json(source)).value
  assert.deepEqual(
    linked,
    compileScenario(source, {
      features: gameFeatures,
      data: openCatalogs(template('works/data/catalog.json')),
    }).ir,
  )
  const plugin = template('works/orchard.scenario.yaml')
  await copyFile(root + 'works/orchard.plugins.yaml', join(dir, 'plugins.yaml'))
  await writeFile(join(dir, 'clock.json'), json(plugin.clock))
  const parts = json([...plugin.compose, ...plugin.inputs])
  assert.deepEqual(
    call([...create, '--plugins', 'plugins.yaml'], 0, parts).value,
    sourceSchema.parse(plugin),
  )
  const failed = call(create, 1, parts)
  assert.deepEqual(failed.locations[0].source, [0, 'use'])
  assert.equal(call(['create', 'scenario', '--stdin', '--clock', '-'], 1).error.code, 'input.conflict')
})
test('map faulty calls, conflicting wiring, cue targets and base-clock errors to each original part while preserving engine paths', async (t) => {
  const { call, dir } = await project(t)
  const file = join(dir, 'story.yaml')
  const first = yaml(fall)
  await writeFile(file, first)
  for (const [part, path, source] of [
    [
      [cue, { ...cue, event: 'absent' }],
      ['inputs', 2, 'event'],
      [1, 'event'],
    ],
    [{ ...fall.wiring, id: 'Other' }, ['wiring', 'id'], ['id']],
    [
      [cue, fall.wiring],
      ['wiring', 'bindings', 1, 'target', 'ref'],
      [1, 'bindings', 0, 'target', 'ref'],
    ],
    [{ use: 'notInstalled', options: {} }, ['compose', 2, 'use'], ['use']],
  ] as const) {
    const bad = call(add, 1, yaml(part))
    assert.deepEqual(bad.error.path, path, JSON.stringify(bad.error))
    assert.equal(bad.locations[0].file, '-')
    assert.deepEqual(bad.locations[0].source, source)
  }
  assert.equal(await readFile(file, 'utf8'), first)
  await writeFile(join(dir, 'clock.json'), json({ ...clock, origin: { at: 'bad', steps: [] } }))
  const invalid = call(create, 1, json(music))
  assert.equal(invalid.locations[0].file, 'clock.json')
  assert.deepEqual(invalid.locations[0].source, ['origin', 'at'])
  const ir = compileScenario(fall, { features: gameFeatures }).ir
  await writeFile(file, yaml(ir))
  assert.equal(call(add, 1, json(cue)).error.code, 'scenario.source')
})
test('resolve relative feature causes at their own source, preserve the engine path and avoid inventing a site for an aggregate limit', async (t) => {
  const { call, dir } = await project(t)
  const { wiring: _, ...body } = fall
  await writeFile(join(dir, 'story.yaml'), json({ ...body, compose: [music] }))
  await writeFile(join(dir, 'clock.json'), json(clock))
  const bad = structuredClone(stone)
  bad.options.height.unit = 's'
  for (const [result, prefix] of [
    [call(create, 1, json([music, bad])), [1]],
    [call(add, 1, json(bad)), []],
  ] as const) {
    assert.deepEqual(result.error.path, ['compose', 1, 'options'])
    const [outer, cause] = result.locations
    assert.equal(outer.code, 'feature.expand')
    assert.deepEqual(outer.path, result.error.path)
    assert.deepEqual(outer.source, [...prefix, 'options'])
    assert.equal(cause.parent, 0)
    assert.deepEqual(cause.path, ['height'])
    assert.equal(cause.file, '-')
    assert.equal(cause.match, 'exact')
    assert.deepEqual(cause.source, [...prefix, 'options', 'height'])
  }
  const unknown = { use: 'notInstalled', options: {} }
  const missing = call(create, 1, json([music, unknown, unknown]))
  assert.deepEqual(
    missing.locations.map((d: { source: unknown }) => d.source),
    [
      [1, 'use'],
      [2, 'use'],
    ],
  )
  const repeated = json([music, music])
  const duplicate = call(create, 1, repeated)
  assert.deepEqual(duplicate.error.path, ['entities', 1, 'id'])
  assert.equal(duplicate.locations[0].match, 'generated')
  const selected = duplicate.locations[0]
  assert.deepEqual(selected.source, [1, 'options', 'id'])
  assert.equal(JSON.parse(repeated.slice(selected.start.offset, selected.end.offset)), music.options.id)
  const overflow = call(add, 1, JSON.stringify(Array(1024).fill(music)))
  assert.equal(overflow.error.code, 'schema.invalid')
  assert.deepEqual(overflow.error.path, ['compose'])
  assert.equal(overflow.locations, undefined)
})
test('an SDK authoring call reads each input once and rejects missing authority before selecting any source', async () => {
  const registry = createRegistry()
  const { command } = parseArgv(create, registry, 'story')
  let count = 0
  const files = {
    project: '.',
    read: async () => {
      count++
      return json(clock)
    },
    stdin: async () => {
      count++
      return json([music, stone, cue, fall.wiring])
    },
  }
  const denied = await execute(command, { ...files, permissions: ['read'] }, registry)
  assert.equal(denied.ok, false)
  assert.equal(count, 0)
  const result = await execute(command, { ...files, permissions: ['read', 'filesystem'] }, registry)
  assert.ok(result.ok, json(result))
  assert.deepEqual(result.value, fall)
  assert.equal(count, 2)
})
