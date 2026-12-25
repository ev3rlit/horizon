import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  at,
  compileGame,
  entity,
  fail,
  game,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { compilePersistence, memoryStore, persistence } from '../../../src/engine/persistence/index.js'
import { reviewer } from '../../../src/engine/review.js'
import { reviewSource } from '../../../works/review.js'
import { gameFeatures } from '../../../works/library.js'
import { openCatalogs } from '../../../src/engine/game-data/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, processRun, expedition, root } from './process.js'

const catalog = 'works/data/catalog.json'
test('validation dispatches no rules at tick zero, preview alone can run them', () => {
  const input = game(entity('Tower', when(at(seconds(0)), fail('tower.frozen'))))
  const raw = stringify(input)
  const args = ['validate', 'source', '--stdin', '--input-format', 'yaml']
  assert.deepEqual(cli(args, 0, raw).value, { valid: true, kind: 'game', entities: 1, rules: 1 })
  const valid = processRun([...args, '--pass-through'], raw)
  assert.equal(valid.status, 0, valid.stderr)
  assert.equal(valid.stderr, '')
  assert.deepEqual(JSON.parse(valid.stdout), input)
  const simulated = cli(['preview', 'declaration', '--stdin', '--at', '0ms'], 1, valid.stdout)
  assert.equal(simulated.error.code, 'tower.frozen')
  assert.equal(simulated.error.phase, 'runtime')
  const expected = reviewSource({ name: '-', text: valid.stdout, format: 'json', through: 0 })
  assert.ok(!expected.ok)
  assert.deepEqual(simulated.locations, expected.locations)
  assert.deepEqual(simulated.error, expected.error)
  assert.equal(cli(['validate', 'source', '--stdin', '--at', '0s'], 1, raw).error.code, 'option.unknown')
})
test('source review and Studio agree on all eight families, including the saved start time', async () => {
  const data = openCatalogs(JSON.parse(await readFile(root + catalog, 'utf8')), 1)
  const checker = reviewer({ features: gameFeatures, data })
  const specs = [
    ['game', 'works/expedition.yaml'],
    ['features', expedition],
    ['scenario', 'works/expedition.scenario.yaml'],
    ['world', 'examples/studio/worlds/01-boreal.json'],
    ['domain', 'packages/cli/examples/beacon.domain.yaml'],
    ['network', 'packages/cli/examples/lift.network.yaml'],
  ] as const
  for (const [kind, name] of specs) {
    const text = await readFile(root + name, 'utf8')
    const format = name.endsWith('.json') ? ('json' as const) : ('yaml' as const)
    const args = ['-f', name, ...(kind === 'scenario' ? ['--data', catalog] : [])]
    const expected = checker.validate({ name, text, format })
    assert.ok(expected.ok)
    const { ok, ...meta } = expected
    assert.deepEqual(cli(['validate', 'source', ...args]).value, { valid: ok, ...meta })
    const report = reviewSource({ name, text, format, through: 5.5 })
    assert.ok(report.ok)
    const { ok: _, ...preview } = report
    assert.equal(preview.kind, kind)
    assert.deepEqual(cli(['preview', 'source', ...args, '--at', '5500ms']).value, preview)
  }
  const run = compileGame(parse(await readFile(root + 'works/expedition.yaml', 'utf8'))).create()
  const policy = compilePersistence(persistence('mountain', 1), memoryStore())
  try {
    run.advanceTo(3.5)
    assert.ok((await policy.save('night', run)).ok)
  } finally {
    run.dispose()
  }
  const saved = await policy.load('night')
  assert.ok(saved.ok)
  for (const [kind, value] of [
    ['save', saved.value],
    ['snapshot', saved.value.snapshot],
  ] as const) {
    const text = JSON.stringify(value)
    const report = reviewSource({ name: '-', text, format: 'json' })
    assert.ok(report.ok)
    const { ok: _, ...expected } = report
    assert.equal(expected.kind, kind)
    assert.equal(expected.time, 3.5)
    assert.deepEqual(cli(['preview', 'source', '--stdin'], 0, text).value, expected)
    const valid = cli(['validate', 'source', '--stdin'], 0, text).value
    assert.ok(valid.valid)
    assert.equal(valid.kind, kind)
    assert.equal(valid.time, undefined)
    assert.deepEqual(valid.save, expected.save)
  }
})
test('raw source selection and parsing errors come from the core reviewer, including stdin', async () => {
  for (const [format, text] of [
    ['json', '{"version": 1,"version": 2}'],
    [
      'yaml',
      'version: 1\ncompose:\n  - use: traveller\n    options: {id: Scout, heat: 50, pace: bad}\n',
    ],
  ] as const) {
    const expected = reviewer({ features: gameFeatures }).validate({ name: '-', format, text })
    assert.ok(!expected.ok)
    for (const verb of ['validate', 'preview']) {
      const response = cli([verb, 'source', '--stdin', '--input-format', format], 1, text)
      assert.deepEqual(response.error, expected.error)
      assert.deepEqual(response.locations, expected.locations)
    }
  }
  const passed = processRun(['validate', 'source', '--stdin', '--pass-through'], '{"version":')
  assert.equal(passed.status, 1)
  assert.equal(passed.stdout, '')
  assert.ok(passed.stderr.length > 0)
  assert.equal(
    cli(['preview', 'source', '-f', expedition, '--at', '9lightyears'], 1).error.code,
    'time.invalid',
  )
  assert.equal(cli(['validate', 'source', '-f', expedition, '--stdin'], 1).error.code, 'input.conflict')
})
test('read-only SDK validation never grants execution or preview permission implicitly', async () => {
  const registry = createRegistry()
  const env = localEnvironment(root, { permissions: ['read', 'filesystem'] })
  for (const verb of ['validate', 'preview']) {
    const args = [verb, 'source', '-f', expedition]
    const { command } = parseArgv(args, registry, 'source-review', root)
    const response = await execute(command, env, registry)
    if (verb === 'validate') {
      assert.ok(response.ok)
      assert.deepEqual(response, cli([...args, '--request-id', 'source-review']))
    } else {
      assert.ok(!response.ok)
      assert.equal(response.error.code, 'permission.denied')
    }
  }
})
