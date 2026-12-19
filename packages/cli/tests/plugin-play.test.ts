import assert from 'node:assert/strict'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { solveIntent } from '../../../src/engine/intent/index.js'
import { registry as pluginRegistry } from '../../../src/engine/plugins/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { gamePlugins } from '../../../works/plugins.js'
import { parseArgv } from '../src/cli.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, root } from './process.js'
import { pin, project } from './sessions.js'

const game = 'works/grove.compose.yaml',
  forest = 'works/grove.plugins.yaml'
const scenario = 'works/orchard.scenario.yaml',
  orchard = 'works/orchard.plugins.yaml'
const read = (file: string) => readFile(root + file, 'utf8')
const doc = async (name: string) => ({ name, text: await read(name), format: 'yaml' as const })
const play = ['-f', scenario, '--plugins', orchard, '--at', '3s']
function inspect(...args: string[]) {
  const out = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(out.status, 0, out.stderr || out.stdout)
  return JSON.parse(out.stdout)
}

test('grove and orchard IR, state, graph and every output match the inspector and replay with no plugin registry', async () => {
  const registry = createRegistry()
  for (const [kind, file, selection, fruit] of [
    ['game', game, forest, 8],
    ['scenario', scenario, orchard, 6],
  ] as const) {
    const args = ['-f', file, '--plugins', selection]
    const { ok, ...expected } = inspect(file, '--plugins=' + selection, '--at=3s', '--trace')
    assert.ok(ok)
    assert.deepEqual(expected.state.values, {
      'Pear.trees': 6,
      'Pear.seedlings': 4,
      'Pear.fruit': fruit,
    })
    assert.equal(cli(['validate', kind, ...args]).value.valid, true)
    const ir = cli(['compile', kind, ...args]).value
    assert.deepEqual(ir, inspect(file, '--plugins=' + selection, '--ir'))
    assert.deepEqual(cli(['simulate', kind, ...args, '--at', '3s', '--trace']).value, expected)
    const { command } = parseArgv(
      ['simulate', kind, '-f', 'compiled.json', '--at', '3s', '--trace'],
      registry,
      kind,
    )
    const result = await execute(
      command,
      {
        project: '.',
        plugins: pluginRegistry(),
        permissions: ['read', 'filesystem', 'execute'],
        read: async (path) => {
          assert.equal(path, 'compiled.json')
          return JSON.stringify(ir)
        },
      },
      registry,
    )
    if (!result.ok) assert.fail(JSON.stringify(result))
    assert.deepEqual(result.value, expected)
    const entity = cli(['inspect', 'entity', 'Pear', ...args, '--at', '3s']).value
    assert.equal(entity.status.values.fruit, fruit)
    assert.deepEqual(entity.outputs, expected.outputs)
  }
})

test('a selected library belongs to one request and fails closed for unrelated declarations or missing capabilities', async () => {
  const registry = createRegistry(),
    env = { ...localEnvironment(root), project: '.' }
  const variants = [orchard, undefined, orchard, forest, orchard, undefined]
  const results = await Promise.all(
    variants.map((path, i) => {
      const { command } = parseArgv(
        [
          'inspect',
          'entity',
          'Pear',
          '-f',
          scenario,
          ...(path ? ['--plugins', path] : []),
          '--at',
          '3s',
        ],
        registry,
        'row-' + i,
      )
      return execute(command, env, registry)
    }),
  )
  for (const [i, result] of results.entries()) {
    assert.equal(result.requestId, 'row-' + i)
    if (variants[i] === orchard) assert.ok(result.ok)
    else {
      assert.ok(!result.ok)
      assert.equal(result.locations?.[0].file, scenario)
      assert.equal(result.locations?.[0].path[0], 'compose')
    }
  }
  assert.equal(
    cli(['simulate', 'game', '-f', 'works/expedition.yaml', '--plugins', forest], 1).error.code,
    'input.conflict',
  )
  assert.equal(
    cli(['validate', 'scenario', '--stdin', '--plugins', '-'], 1).error.code,
    'input.conflict',
  )
  assert.deepEqual(
    cli(['validate', 'scenario', '-f', scenario, '--plugins', '-'], 0, await read(orchard)).value,
    cli(['validate', 'scenario', '-f', scenario, '--plugins', orchard]).value,
  )
  assert.equal(
    cli(['inspect', 'entity', 'Pear', '--session', 'summit', '--plugins', forest], 1).error.code,
    'context.session',
  )
  assert.equal(
    cli(['simulate', 'domain', '-f', game, '--plugins', forest], 1).error.code,
    'option.unknown',
  )
  assert.equal(
    cli(['verify', 'replay', '-f', game, '--against-plugins', forest], 1).error.code,
    'input.conflict',
  )
  const options = cli(['explain', 'system', 'Harvest', '-f', scenario, '--plugins', orchard]).value
  assert.deepEqual(options.writes, ['Pear.fruit'])
  assert.ok(
    cli(['explain', 'component', 'Pear.fruit', '-f', scenario, '--plugins', orchard]).value.writers
      .length,
  )
})

test('stored sessions and a second replay are self-contained after the source and plugin selections become unavailable', async (t) => {
  const { dir, call, session } = await project(t)
  await copyFile(root + scenario, join(dir, 'farm.yaml'))
  await copyFile(root + orchard, join(dir, 'plugins.yaml'))
  const args = ['-f', 'farm.yaml', '--plugins', 'plugins.yaml']
  const ir = call(['compile', 'scenario', ...args]).value
  await writeFile(join(dir, 'record.json'), JSON.stringify(ir))
  const verified = call(['verify', 'replay', ...args, '--against', 'record.json', '--at', '3s']).value
  assert.equal(verified.outputs, 2)
  assert.deepEqual(
    call([
      'verify',
      'replay',
      ...args,
      '--against',
      'farm.yaml',
      '--against-plugins',
      'plugins.yaml',
      '--at',
      '3s',
    ]).value,
    verified,
  )
  const branch = call(['create', 'session', 'summit', ...args, '--at', '1s']).value
  await writeFile(join(dir, 'farm.yaml'), 'missing')
  await writeFile(join(dir, 'plugins.yaml'), 'missing')
  call(['step', 'session', 'summit', '--at', '3s', ...pin(branch.revision)])
  assert.deepEqual(call(['inspect', 'entity', 'Pear', ...session]).value.status.values, {
    trees: 6,
    seedlings: 4,
    fruit: 6,
  })
  assert.equal(call(['replay', 'scenario', '-f', 'record.json', '--at', '3s']).value.outputs.length, 2)
})

test('intent search and revision-checked scenario edits keep the selected library and reject a changed selection before publishing', async (t) => {
  const { call, dir } = await project(t)
  const before = await read(scenario),
    selection = await read(orchard)
  const save = join(dir, 'farm.yaml'),
    pins = join(dir, 'farm.plugins.yaml')
  await writeFile(save, before)
  await writeFile(pins, selection)
  const spec = {
    kind: 'intent',
    version: 1,
    source: parse(before),
    goals: [
      {
        kind: 'value',
        at: '3s',
        signal: { kind: 'ref', entity: 'Pear', component: 'fruit' },
        expected: 10,
      },
    ],
    choices: [{ kind: 'vary', call: 0, option: 'trees', values: [2, 3, 4] }],
  }
  const expected = solveIntent(spec, { features: gamePlugins.link(parse(selection)).features })
  assert.ok(expected.ok)
  const args = ['--plugins', 'farm.plugins.yaml']
  const outcome = call(['solve', 'intent', '--stdin', ...args], 0, JSON.stringify(spec)).value
  assert.deepEqual(outcome, expected.value)
  assert.deepEqual(outcome.source.compose[0], {
    use: 'grove',
    options: { id: 'Pear', trees: 3, capacity: 15 },
  })
  const checked = call(
    ['test', 'intent', '--stdin', ...args],
    0,
    JSON.stringify({ ...spec, source: outcome.source }),
  )
  assert.equal(checked.value.passed, true)
  const update = ['scenario', '-f', 'farm.yaml', '--change', '-', ...args],
    change = JSON.stringify(outcome.change)
  const plan = call(['plan', ...update], 0, change).value
  const apply = ['apply', ...update, ...pin(plan.baseRevision)]
  await writeFile(pins, await read(forest))
  call(apply, 1, change)
  assert.equal(await readFile(save, 'utf8'), before)
  await writeFile(pins, selection)
  assert.equal(call(apply, 0, change).value.applied, true)
  assert.equal(
    call(['inspect', 'entity', 'Pear', '-f', 'farm.yaml', ...args, '--at', '3s']).value.status.values
      .fruit,
    10,
  )
})

test('studio reviewer and the CLI agree on the selected lock, two outputs, and both diagnostic documents', async (t) => {
  const input = { ...(await doc(scenario)), plugins: await doc(orchard), through: 3 }
  const result = reviewSource(input)
  if (!result.ok) assert.fail(JSON.stringify(result))
  const { ok, ...observed } = result
  assert.ok(ok)
  assert.equal(observed.outputs, 2)
  assert.deepEqual(cli(['preview', 'source', ...play]).value, observed)
  const valid = cli(['validate', 'source', ...play.slice(0, -2)]).value
  assert.deepEqual(valid.plugins, gamePlugins.link(parse(input.plugins.text)).lock)
  assert.equal(valid.valid, true)
  const forward = processRun(['validate', 'source', ...play.slice(0, -2), '--pass-through'])
  assert.equal(forward.status, 0, forward.stderr)
  assert.deepEqual(JSON.parse(forward.stdout), parse(input.text))
  const { dir, call } = await project(t)
  for (const [main, plugins, origin] of [
    [input.text, input.plugins.text.replace('orchard, version: 1', 'orchard, version: 2'), 'pins.yaml'],
    [input.text, 'kind: plugins\nrequires: [', 'pins.yaml'],
    [input.text.replace('trees: 2', 'trees: 20'), input.plugins.text, 'farm.yaml'],
  ]) {
    await writeFile(join(dir, 'farm.yaml'), main)
    await writeFile(join(dir, 'pins.yaml'), plugins)
    const expected = reviewSource({
      ...input,
      name: 'farm.yaml',
      text: main,
      plugins: { ...input.plugins, name: 'pins.yaml', text: plugins },
    })
    assert.ok(!expected.ok)
    for (const verb of ['validate', 'preview']) {
      const response = call([verb, 'source', '-f', 'farm.yaml', '--plugins', 'pins.yaml'], 1)
      assert.deepEqual(response.error, expected.error)
      assert.deepEqual(response.locations, expected.locations)
      assert.equal(response.locations[0].file, origin)
    }
  }
})

test('editor recommendations and diagnostics use the selected package, shell lookup stays inside the project', async () => {
  const text = 'version: 1\ncompose:\n  - use: ha'
  const complete = ['complete', 'source', '--stdin']
  assert.deepEqual(
    cli([...complete, '--plugins', orchard], 0, text).value.map((x: { label: string }) => x.label),
    ['harvest'],
  )
  assert.deepEqual(cli([...complete, '--plugins', forest], 0, text).value, [])
  const manifests = cli(complete, 0, 'kind: plugins\nversion: 1\nrequires:\n  - id: sim').value
  assert.equal(manifests[0].label, 'simulation.forest')
  assert.equal(cli(['diagnose', 'source', '-f', scenario, '--plugins', orchard]).value.valid, true)
  assert.equal(cli(['diagnose', 'source', '-f', scenario, '--plugins', forest]).value.valid, false)
  const bad = (await read(orchard)).replace('genre.orchard', 'genre.missing')
  assert.equal(
    cli(['diagnose', 'source', '--stdin'], 0, bad).value.diagnostics[0].code,
    'plugin.missing',
  )
  for (const [verb, kind, prefix, candidate] of [
    ['inspect', 'entity', 'Pe', 'Pear'],
    ['explain', 'system', 'Ha', 'Harvest'],
    ['explain', 'component', 'Pear.f', 'Pear.fruit'],
  ]) {
    const lookup = processRun([
      'complete',
      '--',
      verb,
      kind,
      '-f',
      scenario,
      '--plugins',
      orchard,
      prefix,
    ])
    assert.equal(lookup.stdout.trim(), candidate)
  }
})
