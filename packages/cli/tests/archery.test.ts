import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { compileScenario } from '../../../src/engine/scenario.js'
import { languageTools } from '../../../src/engine/language/index.js'
import { type Output } from '../../../src/engine/composition/index.js'
import { gamePlugins } from '../../../works/plugins.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const file = 'packages/cli/examples/archery.scenario.yaml'
const plugins = 'packages/cli/examples/archery.plugins.yaml'
const read = (path: string) => readFileSync(root + path, 'utf8')
const story = read(file),
  selection = read(plugins)
const { features } = gamePlugins.link(parse(selection))
const select = ['--plugins', plugins]
const input = ['-f', file, ...select]
const end = ['--at', '625ms']

test('one selection resolves a repaired plugin reference in the editor, service and process with no cross-request leakage', async () => {
  const tools = languageTools({ features })
  const broken = story.replace('actor: Ranger', 'actor: Lost')
  const offset = broken.indexOf('Lost')
  const text = { name: '-', format: 'yaml' as const, text: broken }
  const fixes = cli(
    ['complete', 'source', '--stdin', ...select, '--offset', String(offset)],
    0,
    broken,
  ).value
  assert.deepEqual(fixes, unwrap(tools.complete(text, offset)))
  assert.deepEqual(
    fixes.map(({ label }: { label: string }) => label),
    ['Ranger'],
  )
  const [fix] = fixes
  const next = broken.slice(0, fix.start) + fix.text + broken.slice(fix.end)
  assert.equal(next, story)
  const command = ['resolve', 'source', '--offset', String(offset + 2)]
  const expected = unwrap(tools.definitions({ ...text, text: next }, offset + 2))
  assert.deepEqual(
    expected.map((d) => d.path),
    [['compose', 0, 'options', 'id']],
  )
  const result = cli([...command, ...input, '--request-id', 'archer'])
  assert.deepEqual(result.value, expected)
  assert.deepEqual(cli([...command, '-f', file, '--plugins', '-'], 0, selection).value, expected)
  assert.equal(cli([...command, '--stdin', '--plugins', '-'], 1, next).error.code, 'input.conflict')
  const registry = createRegistry()
  const reads: string[] = []
  const env = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    async read(path: string) {
      reads.push(path)
      return read(path)
    },
  }
  const request = parseArgv([...command, ...input], registry, 'archer').command
  assert.deepEqual(await execute(request, env, registry), result)
  assert.deepEqual(reads, [file, plugins])
  assert.deepEqual(cli([...command, '-f', file]).value, [])
  const denied = await execute(request, { ...env, permissions: ['read'] }, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  assert.equal(reads.length, 2)
})

test('two addressed abilities sharing a cooldown match the engine, inspector and plugin-free replay down to the tick', () => {
  const { ir, plan } = compileScenario(parse(story), { features })
  const compiled = cli(['compile', 'scenario', ...input]).value
  assert.deepEqual(compiled, ir)
  const out = processRun([file, '--plugins=' + plugins, '--at=625ms', '--trace'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(out.status, 0, out.stderr)
  const { ok, ...inspected } = JSON.parse(out.stdout)
  assert.ok(ok)
  const shot = cli(['simulate', 'scenario', ...input, ...end, '--trace']).value
  assert.deepEqual(shot, inspected)
  assert.deepEqual(
    cli(['simulate', 'scenario', '--stdin', ...end, '--trace'], 0, JSON.stringify(compiled)).value,
    shot,
  )
  const outputs: Output[] = []
  const run = plan.prepare({ inputs: ir.inputs, seed: ir.seed, onEmit: (o) => outputs.push(o) })
  try {
    run.advanceToTick(625000)
    assert.deepEqual(shot.state, run.inspect())
    assert.deepEqual(shot.outputs, outputs)
    assert.deepEqual(
      outputs.map((o) => [o.time, o.name, o.entity, o.value]),
      [
        [0, 'contact', 'East', 4],
        [0.25, 'ready', 'Ranger', 250000],
        [0.25, 'contact', 'West', 0],
        [0.375, 'ready', 'Ranger', 375000],
        [0.375, 'contact', 'East', 0],
        [0.625, 'ready', 'Ranger', 625000],
      ],
    )
    assert.equal(shot.state.values['Ranger.energy'], 0)
  } finally {
    run.dispose()
  }
})

test('bad actor, duration, energy bill and early shot highlight the authored option in both run and preview', () => {
  for (const [before, after, code, index, field, token] of [
    ['actor: Ranger', 'actor: Lost', 'composition.invalid', 3, 'actor', 'Lost'],
    ['cooldown: 250ms', 'cooldown: 1ns', 'ability.duration', 3, 'cooldown', '1ns'],
    ['cost: 3', 'cost: 9', 'ability.resource', 3, 'cost', '9'],
    ['at: 250ms', 'at: 249.999ms', 'ability.cooldown', 4, 'cooldown', '125ms'],
  ] as const) {
    const bad = story.replace(before, after)
    for (const args of [
      ['simulate', 'scenario'],
      ['preview', 'source'],
    ]) {
      const result = cli([...args, '--stdin', ...select, ...end], 1, bad)
      const loc = result.locations.find((d: { code: string }) => d.code === code)
      assert.ok(loc, JSON.stringify(result.error))
      assert.deepEqual(loc.source, ['compose', index, 'options', field])
      assert.equal(bad.slice(loc.start.offset, loc.end.offset), token)
    }
  }
})
