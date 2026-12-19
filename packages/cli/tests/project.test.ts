import assert from 'node:assert/strict'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { entity, component, game, world } from '../../../src/engine/composition/index.js'
import { compileDomain } from '../../../src/engine/domains/index.js'
import { gameFeatures } from '../../../works/library.js'
import { defineWorld } from '../../../src/engine/world.js'
import { cli, root, expedition, processRun, replay } from './process.js'
import { project, pin } from './sessions.js'

const base = 'packages/cli/examples/starter.world.json'
const starter = defineWorld(JSON.parse(readFileSync(root + base, 'utf8')))
const authoring = parse(readFileSync(root + expedition, 'utf8'))
const inputs = JSON.parse(readFileSync(root + replay, 'utf8'))
const domain = 'packages/cli/examples/beacon.domain.yaml'
test('world, game and entity fragments remain usable as inputs to the same composer', async (t) => {
  const { call, dir, flags } = await project(t)
  const made = call(['create', 'world', 'North Pass']).value
  assert.deepEqual(made, starter)
  const blank = call(['create', 'entity', 'Guide']).value
  assert.deepEqual(blank, entity('Guide'))
  const options = { heat: 70, pace: 6 }
  const source = processRun(
    ['create', 'entity', 'Guide', '--with', 'traveller', '--stdin', '--pass-through', ...flags],
    JSON.stringify(options),
  )
  assert.equal(source.status, 0, source.stderr)
  const guide = JSON.parse(source.stdout)
  assert.deepEqual(
    guide,
    gameFeatures.expand({
      version: 1,
      compose: [{ use: 'traveller', options: { id: 'Guide', ...options } }],
    })[0],
  )
  assert.ok('kind' in guide && guide.kind === 'entity')
  await writeFile(join(dir, 'guide.json'), source.stdout)
  const bag = entity('Satchel', component('apples', 3))
  await writeFile(join(dir, 'bag.json'), JSON.stringify(bag))
  const more = call(['compose', 'entity', 'Guide', '-f', 'guide.json', '--with', 'bag.json']).value
  assert.deepEqual(more, entity('Guide', guide, bag))
  const merged = call(
    ['compose', 'game', '-f', 'game.yaml', '--with', '-'],
    0,
    JSON.stringify(more),
  ).value
  assert.deepEqual(merged, game(gameFeatures.expand(authoring), more))
  const expected = world('North Pass', starter, merged, inputs)
  await writeFile(join(dir, 'base.json'), JSON.stringify(made))
  const built = call(
    ['compose', 'world', '-f', 'base.json', '--with', '-', '--replay', 'inputs.json'],
    0,
    JSON.stringify(merged),
  ).value
  assert.deepEqual(built, expected)
  assert.equal(
    call(['simulate', 'world', '--stdin', '--at', '5.5s'], 0, JSON.stringify(built)).value.simulation
      .values['Scout.speed'],
    3.2,
  )
  assert.equal(
    call(
      ['create', 'entity', 'Guide', '--with', 'traveller', '--stdin'],
      1,
      JSON.stringify({ ...options, id: 'Scout' }),
    ).error.code,
    'entity.identity',
  )
})
test('a project stores original fragments and stages before an explicit, versioned append', async (t) => {
  const { dir, call, flags } = await project(t)
  const file = 'trip.project.json'
  const path = join(dir, file)
  const create = ['create', 'project', 'trip']
  const dry = call([...create, '--dry-run', '--read-only']).value
  await assert.rejects(readFile(path), { code: 'ENOENT' })
  const first = call(create).value
  assert.deepEqual(first, { ...dry, applied: true })
  assert.equal(call(create, 1).error.code, 'revision.conflict')
  const args = ['compose', 'project', '-f', file, '--with', 'game.yaml', '--replay', 'inputs.json']
  const original = await readFile(path, 'utf8')
  const plan = call([...args, '--dry-run']).value
  assert.equal(plan.baseRevision, first.nextRevision)
  assert.equal(call(args, 1).error.code, 'revision.required')
  assert.equal(
    call([...args, '--read-only', ...pin(plan.baseRevision)], 1).error.code,
    'permission.denied',
  )
  assert.equal(await readFile(path, 'utf8'), original)
  const applied = call([...args, ...pin(plan.baseRevision)]).value
  assert.deepEqual(applied, { ...plan, applied: true })
  const saved = await readFile(path, 'utf8')
  assert.deepEqual(JSON.parse(saved).parts[0], authoring)
  const inspected = call(['inspect', 'project', '-f', file]).value
  assert.equal(inspected.revision, applied.nextRevision)
  assert.deepEqual(inspected.entities, ['Scout'])
  assert.equal(call([...args, ...pin(first.nextRevision)], 1).error.code, 'revision.conflict')
  call([...args, ...pin(applied.nextRevision)], 1)
  assert.equal(await readFile(path, 'utf8'), saved)
  await writeFile(join(dir, 'game.yaml'), '[')
  await writeFile(join(dir, 'inputs.json'), '[')
  const compiled = processRun(['compile', 'project', '-f', file, '--pass-through', ...flags])
  assert.equal(compiled.status, 0, compiled.stderr)
  assert.deepEqual(
    JSON.parse(compiled.stdout),
    world('trip', starter, game(gameFeatures.expand(authoring)), inputs),
  )
  assert.equal(call(['validate', 'project', '--stdin'], 0, saved).value.valid, true)
})
test('a domain attaches through the public world composer and a catalog scenario becomes portable', async (t) => {
  const { dir, call } = await project(t)
  const plan = compileDomain(parse(readFileSync(root + domain, 'utf8')))
  assert.deepEqual(cli(['compose', 'world', '-f', base, '--with', domain]).value, plan.attach(starter))
  const scenario = 'works/expedition.scenario.yaml',
    data = 'works/data/catalog.json'
  await copyFile(root + scenario, join(dir, 'story.yaml'))
  await copyFile(root + data, join(dir, 'data.json'))
  const source = ['--with', 'story.yaml', '--data', 'data.json']
  call(['create', 'project', 'route', ...source])
  const ir = cli(['compile', 'scenario', '-f', scenario, '--data', data]).value
  await writeFile(join(dir, 'data.json'), '{}')
  const compiled = call(['compile', 'project', '-f', 'route.project.json']).value
  assert.deepEqual(compiled, world('route', { ...starter, seed: ir.seed }, ir.game, ir.inputs))
  assert.equal(
    call(['simulate', 'world', '--stdin', '--at', '5.5s'], 0, JSON.stringify(compiled)).value.simulation
      .values['Scout.heat'],
    40,
  )
})

test('input conflicts, truncated changes and competing scenario seeds preserve the project', async (t) => {
  const { dir, call } = await project(t)
  const file = 'route.project.yaml'
  const create = ['create', 'project', 'route', '--output', file]
  const stdin = ['--with', '-']
  assert.equal(call([...create, '--world', '-', ...stdin], 1).error.code, 'input.conflict')
  const guide = entity('Guide', component('heat', 50))
  const first = call([...create, ...stdin], 0, JSON.stringify(guide)).value
  const read = () => readFile(join(dir, file), 'utf8')
  const original = await read()
  const append = ['compose', 'project', '-f', file, ...stdin, ...pin(first.nextRevision)]
  const story = cli([
    'compile',
    'scenario',
    '-f',
    'works/expedition.scenario.yaml',
    '--data',
    'works/data/catalog.json',
  ]).value
  const mismatch = call(append, 1, JSON.stringify(story))
  assert.equal(mismatch.error.code, 'project.seed')
  assert.deepEqual(mismatch.error.path, ['parts', 1, 'seed'])
  assert.deepEqual(mismatch.locations[0].source, ['seed'])
  assert.equal(mismatch.locations[0].file, '-')
  assert.equal(call(append, 1, '{"kind":').error.code, 'input.syntax')
  assert.equal(await read(), original)
  assert.deepEqual(call(['compile', 'project', '-f', file]).value.simulation.game, game(guide))
})
