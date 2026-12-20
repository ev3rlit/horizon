import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import {
  add,
  at,
  seconds,
  event,
  emit,
  numberInput,
  field,
  payload,
  entity,
  game,
  derive,
  ref,
  defineFeature,
  override,
} from '../../../src/engine/composition/index.js'
import { marker, playWhen, seekWhen } from '../../../src/engine/animation/index.js'
import {
  plugin,
  registry as pluginRegistry,
  provides,
  reads,
  writes,
} from '../../../src/engine/plugins/index.js'
import { gameFeatures } from '../../../works/library.js'
import { cli, root } from './process.js'
import { project } from './sessions.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute, responseSchema, type Environment } from '../src/index.js'
const start = playWhen(at(seconds(0)))
const invalid = gameFeatures.use('playhead', {
  id: 'Lift',
  controls: [
    start,
    seekWhen(event('jump', field('position', numberInput(0, 1))), add(1, payload('typo'))),
  ],
})
const failed = gameFeatures.use('playhead', {
  id: 'Lift',
  controls: [start, seekWhen(at(seconds(0.5)), add(-2, 1))],
})
const calls = { version: 1, compose: [invalid] }
const leaf = ['controls', 1, 'seconds', 'right', 'field']
const json = (v: unknown) => JSON.stringify(v, null, 2)
const intent = parse(readFileSync(root + 'works/scout.intent.yaml', 'utf8'))
const starter = 'packages/cli/examples/starter.world.json'
const projectDoc = {
  kind: 'everlight.cli-project',
  version: 1,
  id: 'demo',
  base: JSON.parse(readFileSync(root + starter, 'utf8')),
  parts: [entity('Lamp'), calls],
}

test('linked games and worlds identify the original seek field, even after shifting compiled entity slots', () => {
  const yaml = stringify(calls).replaceAll('\n', '\r\n')
  const first = cli(['validate', 'game', '--stdin'], 1, yaml)
  assert.deepEqual(first.locations[0].source, ['compose', 0, 'options', ...leaf])
  for (const [args, prefix, doc, offset] of [
    [['create', 'game', '--stdin'], [], yaml, 0],
    [['compose', 'game', '-f', 'packages/cli/examples/survey.game.yaml', '--with', '-'], [], yaml, 2],
    [['compose', 'world', '-f', starter, '--with', '-'], [], yaml, 0],
    [['validate', 'project', '--stdin'], ['parts', 1], json(projectDoc), 1],
  ] as const) {
    const result = cli([...args], 1, doc)
    const row = result.locations[0]
    assert.deepEqual(row.source, [...prefix, ...first.locations[0].source], args.join(' '))
    assert.deepEqual(row.origin, row.source)
    assert.equal(row.file, '-')
    assert.equal(row.match, 'generated')
    assert.equal(row.path[row.path.indexOf('entities') + 1], offset)
    assert.equal(doc.slice(row.start.offset, row.end.offset).replaceAll('"', ''), 'typo')
  }
})

test('intent goals and nested operation causes share a source prefix without rewriting executable paths', () => {
  const append = (item: typeof invalid) => ({
    ...intent,
    source: { ...intent.source, compose: [...intent.source.compose, item] },
  })
  const run = (item: typeof invalid) => cli(['test', 'intent', '--stdin'], 1, json(append(item)))
  const source = ['source', 'compose', 2, 'options']
  const compile = run(invalid)
  assert.deepEqual(compile.locations[0].source, [...source, ...leaf])
  assert.deepEqual(compile.error.path.slice(0, 3), ['source', 'entities', 1])
  const played = run(failed)
  assert.equal(played.error.code, 'intent.unsatisfied')
  const [goal, timer, cause] = played.locations
  assert.deepEqual(goal.source, ['goals', 0])
  assert.deepEqual(timer.source, [...source, ...leaf.slice(0, 3)])
  assert.deepEqual(cause.source, timer.source)
  assert.deepEqual(cause.path, ['seconds'])
  assert.equal(cause.parent, 1)
  assert.deepEqual(
    cli(['explain', 'error', '--stdin'], 0, json(played)).value.locations,
    played.locations,
  )
})

test('catalog expansion and split scenario sources retain the added feature and leaf', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'clock.json'), json(intent.source.clock))
  const added = [{ event: 'jump', at: '1s', value: { position: 1 } }, invalid]
  const result = call(['create', 'scenario', '--clock', 'clock.json', '--stdin'], 1, stringify(added))
  assert.equal(result.error.code, 'input.unknownField')
  assert.deepEqual(result.locations[0].source, [1, 'options', ...leaf])
  const args = [
    'compose',
    'scenario',
    '-f',
    'works/expedition.scenario.yaml',
    '--data',
    'works/data/catalog.json',
    '--with',
    '-',
  ]
  const expanded = cli(args, 1, json(invalid))
  assert.deepEqual(expanded.locations[0].source, ['options', ...leaf])
  assert.equal(expanded.locations[0].match, 'generated')
  assert.equal(expanded.locations[0].file, '-')
  const base = parse(readFileSync(root + 'works/expedition.scenario.yaml', 'utf8'))
  const story = { ...base, compose: [...base.compose, invalid] }
  const full = cli(
    ['validate', 'scenario', '--data', 'works/data/catalog.json', '--stdin'],
    1,
    json(story),
  )
  assert.deepEqual(full.error, expanded.error)
  assert.deepEqual(full.locations[0].source, ['compose', 2, 'options', ...leaf])
})

test('a selected catalog row keeps its logical field in origin and highlights the query in the supplied part', async () => {
  const registry = createRegistry()
  const seen: string[] = []
  const traveller = defineFeature(
    z.object({ id: z.string() }),
    ({ id }) => (id === 'Porter' ? entity(id, derive('total', ref('absent'))) : entity(id)),
    {
      sourcePath() {
        seen.push('id')
        return ['id']
      },
    },
  )
  const plugins = pluginRegistry(
    plugin('tour.group', 1, provides('guide', traveller, reads('absent'), writes('total'))),
  )
  const row = { use: 'guide', from: { select: { kind: 'all', collection: 'travellers' }, follow: [] } }
  const files: Record<string, string> = {
    'clock.json': json(intent.source.clock),
    'group.yaml': stringify(row),
    'catalog.json': readFileSync(root + 'works/data/catalog.json', 'utf8'),
    'tour.yaml': 'kind: plugins\nversion: 1\nrequires: [{id: tour.group, version: 1}]',
  }
  const env: Environment = {
    project: '.',
    plugins,
    permissions: ['read', 'filesystem'],
    read: async (f) => files[f],
  }
  const argv = [
    'create',
    'scenario',
    '--clock',
    'clock.json',
    '-f',
    'group.yaml',
    '--schema-version',
    '1',
    '--data',
    'catalog.json',
    '--plugins',
    'tour.yaml',
  ]
  const result = await execute(parseArgv(argv, registry, 'row').command, env, registry)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'composition.invalid', json(result))
  const site = result.locations![0]
  assert.deepEqual(site.origin, ['from', 1, 'id'])
  assert.deepEqual(site.source, ['from'])
  assert.equal(site.file, 'group.yaml')
  assert.equal(site.match, 'generated')
  assert.deepEqual(seen, ['id'])

  seen.length = 0
  files['route.json'] = json({ version: 1, compose: [{ use: 'guide', options: { id: 'Porter' } }] })
  const build = ['create', 'game', '-f', 'route.json', '--plugins', 'tour.yaml']
  const direct = await execute(parseArgv(build, registry, 'once').command, env, registry)
  assert.ok(!direct.ok)
  assert.deepEqual(direct.locations![0].source, ['compose', 0, 'options', 'id'])
  assert.deepEqual(seen, ['id'])
})

test('composing a clock with two markers preserves the original control and marker source paths', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'dock.json'), JSON.stringify(entity('Dock')))
  for (const fault of ['control', 'marker']) {
    const broken = ref('Absent', 'weight')
    const clock = gameFeatures.use('playhead', {
      id: 'Lift',
      controls: [playWhen(at(seconds(0))), seekWhen(event('align'), fault === 'control' ? broken : 0)],
      markers: [
        marker(seconds(0.25), emit('arrival', 1)),
        marker(seconds(0.5), emit('unload', fault === 'marker' ? broken : 2)),
      ],
    })
    const source = stringify({ version: 1, compose: [clock] })
    const expected = cli(['validate', 'game', '--stdin'], 1, source)
    assert.equal(expected.error.code, 'composition.invalid')
    const leaf =
      fault === 'control'
        ? ['controls', 1, 'seconds', 'entity']
        : ['markers', 1, 'effects', 0, 'value', 'entity']
    assert.deepEqual(expected.locations[0].source, ['compose', 0, 'options', ...leaf])
    for (const args of [
      ['create', 'game', '--stdin'],
      ['compose', 'game', '-f', 'dock.json', '--with', '-'],
      ['compose', 'game', '--stdin', '--with', 'dock.json'],
    ]) {
      const failed = call(args, 1, source)
      const [location] = failed.locations
      assert.equal(failed.error.code, expected.error.code)
      assert.equal(location.file, '-')
      assert.deepEqual(location.source, expected.locations[0].source)
      assert.equal(source.slice(location.start.offset, location.end.offset), 'Absent')
    }
  }
})

test('plugin offsets survive a cross-document override and a faulty source mapper stays secondary', async () => {
  for (const faulty of [false, true]) {
    const registry = createRegistry()
    const seen: unknown[] = []
    let expansions = 0
    const feature = defineFeature(
      z.object({ owners: z.array(z.string()) }),
      ({ owners }) => {
        expansions++
        return [entity('Leaf'), override(entity(owners[1], derive('total', ref('absent'))))]
      },
      {
        sourcePath(path, part, options) {
          seen.push([path.slice(0, 2), part, options, Object.isFrozen(options)])
          if (faulty) throw Error('private detail')
          return ['owners', part]
        },
      },
    )
    const plugins = pluginRegistry(
      plugin('map.test', 1, provides('place', feature, reads('absent'), writes('total'))),
    )
    const source = { version: 1, compose: [{ use: 'place', options: { owners: ['Leaf', 'Bin'] } }] }
    const files: Record<string, string> = {
      'base.json': json(game(entity('Other'), entity('Bin'))),
      'places.yaml': stringify(source),
      'plugins.yaml': 'kind: plugins\nversion: 1\nrequires: [{id: map.test, version: 1}]',
    }
    const env: Environment = {
      project: '.',
      plugins,
      permissions: ['read', 'filesystem'],
      read: async (file) => files[file],
    }
    const argv = [
      'compose',
      'game',
      '-f',
      'base.json',
      '--with',
      'places.yaml',
      '--plugins',
      'plugins.yaml',
    ]
    const result = await execute(parseArgv(argv, registry, 'places').command, env, registry)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'composition.invalid')
    assert.equal(expansions, 1)
    const row = result.locations![0]
    assert.deepEqual(seen, [[['entities', 0], 1, source.compose[0].options, true]])
    assert.equal(row.file, 'places.yaml')
    assert.deepEqual(row.source, ['compose', 0, 'options', ...(faulty ? [] : ['owners', 1])])
    assert.equal(row.projectionError?.code, faulty ? 'source.invalidProjection' : undefined)
    assert.ok(!json(result).includes('private detail'))
    assert.deepEqual(responseSchema.parse(result), result)
    const unpacked = cli(['explain', 'error', '--stdin'], 0, json(result))
    assert.deepEqual(unpacked.value.locations, result.locations)
  }
})
