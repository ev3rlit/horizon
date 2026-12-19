import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { entity, game, expandGame, asIssue, world } from '../../../src/engine/composition/index.js'
import { gameFeatures } from '../../../works/library.js'
import { cli, root, expedition } from './process.js'
import { project, pin } from './sessions.js'

const base = JSON.parse(readFileSync(root + 'packages/cli/examples/starter.world.json', 'utf8'))
const features = parse(readFileSync(root + expedition, 'utf8'))
const existing = entity('Scout')
const recipe = (...parts: unknown[]) => ({
  version: 1,
  kind: 'everlight.cli-project',
  id: 'camp',
  base,
  parts,
})
const read = (text: string, location: { start: { offset: number }; end: { offset: number } }) =>
  text.slice(location.start.offset, location.end.offset)
const closed = [{ at: 3, event: 'closed', value: 1 }]
test('stored project diagnostics follow entity and replay offsets through every world consumer', () => {
  const doc = recipe(features, game(entity('Guide')), existing)
  const text = JSON.stringify(doc, null, 2)
  let expected
  try {
    world('camp', base, expandGame(gameFeatures, features), game(entity('Guide')), existing)
  } catch (error) {
    expected = asIssue(error)
  }
  assert.equal(expected?.code, 'schema.invalid')
  for (const options of [
    ['validate'],
    ['compile'],
    ['run'],
    ['test'],
    ['build', '--output', 'forbidden.json', '--dry-run'],
  ]) {
    const [verb, ...rest] = options
    const result = cli([verb, 'project', '--stdin', ...rest], 1, text)
    assert.deepEqual(result.error, expected)
    const first = result.locations?.[0]
    assert.deepEqual(first?.path, ['simulation', 'game', 'entities', 2, 'id'])
    assert.deepEqual(first.source, ['parts', 2, 'id'])
    assert.equal(first.file, '-')
    assert.equal(read(text, first), '"Scout"')
  }
  const inputs = [{ at: 1, event: 'shelter', entity: 'Scout', value: 1 }]
  const candidate = stringify(recipe(features, inputs, closed))
  const result = cli(['compile', 'project', '--stdin'], 1, candidate)
  assert.deepEqual(result.locations[0].path, ['simulation', 'inputs', 1])
  assert.deepEqual(result.locations[0].source, ['parts', 2, 0])
  assert.match(read(candidate, result.locations[0]), /closed/)
})
test('generated project rows point to the right feature call and malformed options to their original scalar', async (t) => {
  const { dir, call } = await project(t)
  const name = 'trip.project.yaml'
  const contents = '# 🏔️ trip\r\n' + stringify(recipe(existing, features)).replaceAll('\n', '\r\n')
  await writeFile(join(dir, name), contents)
  const result = call(['inspect', 'project', '-f', name], 1)
  const first = result.locations?.[0]
  assert.deepEqual(first?.source, ['parts', 1, 'compose', 0, 'options'])
  assert.deepEqual(first.origin, first.source)
  assert.equal(first.match, 'generated')
  assert.match(read(contents, first), /Scout/)
  const invalid = structuredClone(features)
  invalid.compose[0].options.heat = 'hot'
  const text = JSON.stringify(recipe(invalid))
  const bad = call(['validate', 'project', '--stdin'], 1, text)
  assert.deepEqual(bad.locations[0].source, ['parts', 0, 'compose', 0, 'options', 'heat'])
  assert.equal(read(text, bad.locations[0]), '"hot"')
})
test('two failed attachments select the replay and binding independently without publishing a candidate', async (t) => {
  const { dir, call } = await project(t)
  const name = 'ridge.project.json'
  const source = await readFile(join(dir, 'inputs.json'), 'utf8')
  const initial = call([
    'create',
    'project',
    'ridge',
    '--with',
    'game.yaml',
    '--replay',
    'inputs.json',
  ]).value
  const original = await readFile(join(dir, name), 'utf8')
  const badInput = JSON.stringify([{ at: 8, event: 'closed', value: 1 }])
  const binding = {
    kind: 'bind',
    channel: 'environment.haze',
    source: { kind: 'ref', entity: 'Guide', component: 'ice' },
  }
  const text = JSON.stringify(binding)
  await writeFile(join(dir, 'wind.json'), text)
  const append = [
    'compose',
    'project',
    '-f',
    name,
    '--with',
    'wind.json',
    '--replay',
    '-',
    ...pin(initial.nextRevision),
  ]
  for (const args of [append, [...append, '--dry-run']]) {
    const failed = call(args, 1, badInput)
    const [record, link] = failed.locations ?? []
    assert.deepEqual(record?.path, ['simulation', 'inputs', JSON.parse(source).length])
    assert.equal(record.file, '-')
    assert.deepEqual(record.source, [0])
    assert.equal(read(badInput, record), badInput.slice(1, -1))
    assert.equal(link.file, 'wind.json')
    assert.deepEqual(link.source, ['source'])
    assert.deepEqual(JSON.parse(read(text, link)), binding.source)
    assert.equal(await readFile(join(dir, name), 'utf8'), original)
  }
  const generated = call(
    ['compose', 'project', '-f', name, '--with', 'game.yaml', ...pin(initial.nextRevision)],
    1,
  )
  assert.deepEqual(generated.locations[0].source, ['compose', 0, 'options'])
  assert.equal(generated.locations[0].file, 'game.yaml')
  assert.equal(generated.locations[0].match, 'generated')
  assert.equal(await readFile(join(dir, name), 'utf8'), original)
})
test('a reordered scenario schedule selects its list while runtime errors keep exact rule sites', () => {
  const { clock, seed } = parse(readFileSync(root + 'works/expedition.scenario.yaml', 'utf8'))
  const story = JSON.stringify({
    ...features,
    kind: 'scenario',
    clock,
    seed,
    inputs: [
      { at: '44s', event: 'shelter', entity: 'Scout' },
      { at: '3s', event: 'shelter', entity: 'Scout' },
    ],
  })
  const invalid = cli(['create', 'project', 'trip', '--with', '-', '--dry-run'], 1, story)
  assert.deepEqual(invalid.error.path, ['simulation', 'inputs', 1, 'at'])
  const first = invalid.locations[0]
  assert.deepEqual(first.source, ['inputs'])
  assert.equal(first.match, 'ancestor')
  assert.deepEqual(JSON.parse(read(story, first)), JSON.parse(story).inputs)
  const example = (name: string) => parse(readFileSync(root + 'packages/cli/examples/' + name, 'utf8'))
  const ferry = example('ferry.game.yaml'),
    inputs = example('ferry.replay.json')
  const baseGame = world('Dock', base, game(entity('Guide')))
  const text = JSON.stringify({ ...recipe(ferry, inputs), base: baseGame }, null, 2)
  const failed = cli(['test', 'project', '--stdin'], 1, text)
  assert.equal(failed.error.code, 'route.none')
  assert.deepEqual(
    failed.locations.map((d: { code: string }) => d.code),
    ['route.none', 'dock.closed'],
  )
  for (const location of failed.locations) {
    assert.deepEqual(location.path.slice(0, 2), ['entities', 1])
    assert.deepEqual(location.source, ['parts', 0, 'entities', 0, ...location.path.slice(2)])
    assert.equal(JSON.parse(read(text, location)).code, location.code)
  }
})

test('a template error and a loose replay refer to the files which supplied them', async (t) => {
  const { dir, call } = await project(t)
  const template = 'base.json'
  const bad = { ...base, seed: -1 }
  await writeFile(join(dir, template), JSON.stringify(bad))
  for (const args of [
    ['create', 'world', 'camp', '-f', template],
    ['create', 'project', 'camp', '--world', template, '--dry-run'],
    ['compose', 'world', '-f', template, '--with', 'game.yaml'],
  ]) {
    const result = call(args, 1)
    assert.deepEqual(result.locations?.[0]?.source, ['seed'])
    assert.equal(result.locations[0].file, template)
  }
  await writeFile(join(dir, template), JSON.stringify(base))
  for (const args of [
    ['compose', 'world', '-f', template],
    ['create', 'project', 'camp', '--world', template, '--dry-run'],
  ]) {
    const result = call([...args, '--with', 'game.yaml', '--replay', '-'], 1, JSON.stringify(closed))
    assert.equal(result.locations[0].file, '-')
    assert.deepEqual(result.locations[0].source, [0])
  }
})
