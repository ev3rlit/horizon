import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  compileGame,
  game,
  entity,
  component,
  derive,
  ref,
  divide,
  set,
  rule,
  event,
  when,
  emit,
  recover,
  reject,
  fail,
  onError,
  parallel,
  sequence,
  wait,
  seconds,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { cli, expedition, processRun, root } from './process.js'
import { project } from './sessions.js'

function inspector(...args: string[]) {
  const result = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 0, result.stdout || result.stderr)
  return JSON.parse(result.stdout)
}
const rescue = game(
  entity(
    'Camp',
    rule(
      'rescue',
      when(
        event('rescue'),
        recover(
          parallel(
            sequence(wait(seconds(1)), reject('trail.closed')),
            sequence(wait(seconds(1)), fail('radio.offline')),
          ),
          onError({ code: 'parallel.failed', kind: 'failure' }, emit('fallback')),
        ),
      ),
    ),
    rule(
      'supply',
      when(
        event('supply'),
        recover(reject('cache.empty'), onError('cache.empty', fail('cache.frozen'))),
      ),
    ),
  ),
)
const args = ['explain', 'failures']
test('static recovery routes and the matching rule are reported without running any effect', async (t) => {
  const { dir, call } = await project(t)
  const text = stringify(rescue)
  await writeFile(join(dir, 'camp.yaml'), text)
  const plan = compileGame(rescue)
  const all = plan.failurePaths()
  assert.ok(all.ok)
  const report = call([...args, '-f', 'camp.yaml']).value
  assert.deepEqual(report, all.value)
  assert.deepEqual(report, inspector(join(dir, 'camp.yaml'), '--failures'))
  const [first, second] = report.rules
  assert.equal(first.id, 'Camp#rescue')
  assert.deepEqual(
    first.unhandled.map((item) => item.code),
    ['trail.closed', 'radio.offline'],
  )
  assert.equal(first.handled[0].code, 'parallel.failed')
  assert.equal(second.unhandled[0].code, 'cache.frozen')
  const focus = call([...args, second.id, '-f', 'camp.yaml', '--locations']).value
  assert.deepEqual(focus.report.rules, [second])
  const origin = focus.locations.find(
    (item: { path: unknown[] }) =>
      JSON.stringify(item.path) === JSON.stringify(second.handled[0].handler),
  )
  assert.match(text.slice(origin.start.offset, origin.end.offset), /cache.empty/)
  assert.equal(origin.file, 'camp.yaml')
  assert.equal(await readFile(join(dir, 'camp.yaml'), 'utf8'), text)
  const seen: string[] = [],
    out: string[] = []
  const sim = plan.create({ onError: (e) => seen.push(e.code), onEmit: (o) => out.push(o.name) })
  try {
    sim.send('rescue')
    assert.deepEqual(out, [])
    sim.advanceTo(1)
    assert.deepEqual(seen, [first.handled[0].code])
    assert.deepEqual(out, ['fallback'])
  } finally {
    sim.dispose()
  }
  const unknown = call([...args, 'Camp#missing', '-f', 'camp.yaml'], 1)
  assert.equal(unknown.error.code, 'analysis.rule')
  assert.equal(unknown.error.context.rule, 'Camp#missing')
})

test('analysis accepts executable declarations, named sessions and a portable report, with exact engine schema and compiled rule identifiers', async (t) => {
  const { call, create, content, session } = await project(t)
  assert.deepEqual(cli(['get', 'schema', 'failures']).value, inspector('--schema=failures'))
  for (const file of [
    expedition,
    'works/expedition.yaml',
    'packages/cli/examples/beacon.domain.yaml',
    'packages/cli/examples/lift.network.yaml',
  ]) {
    const response = cli([...args, '-f', file]).value
    assert.deepEqual(response, inspector(file, '--failures'))
  }
  const story = 'works/orchard.scenario.yaml',
    plugins = 'works/orchard.plugins.yaml'
  const items = ['-f', story, '--plugins', plugins]
  const id = 'Harvest/Pear#0'
  const raw = processRun([...args, id, ...items, '--pass-through'])
  assert.equal(raw.status, 0, raw.stderr)
  const report = JSON.parse(raw.stdout)
  assert.deepEqual(report, inspector(story, '--plugins=' + plugins, '--failures', '--rule=' + id))
  assert.ok(report.rules[0].unhandled.some((item: { code: string }) => item.code === 'grove.empty'))
  assert.equal(processRun(['complete', '--', ...args, ...items, 'Harv']).stdout.trim(), id)
  const valid = cli(['validate', 'failures', '--stdin'], 0, raw.stdout).value
  assert.deepEqual(valid, { valid: true, rules: 1 })
  assert.equal(
    cli(['validate', 'failures', '--stdin'], 1, '{"kind":"game.failures","version":1,"rules":[{}]}')
      .error.code,
    'schema.invalid',
  )
  const generated = cli([...args, id, ...items, '--locations']).value
  assert.ok(generated.locations.some((entry: { match: string }) => entry.match === 'generated'))
  call(create)
  const before = await content()
  assert.deepEqual(call([...args, ...session]).value, cli([...args, '-f', expedition]).value)
  assert.equal(call([...args, '-f', 'game.yaml', ...session], 1).error.code, 'context.session')
  assert.equal(call([...args, '--locations', ...session], 1).error.code, 'input.conflict')
  assert.equal(await content(), before)
})

test('world routes include derived failures, source locations and links without invoking a simulation or reading twice', async () => {
  const machine = game(
    entity(
      'Mill',
      component('wheat', 3),
      derive('ratio', divide(1, ref('wheat'))),
      when(event('clear'), set('wheat', 0)),
    ),
  )
  const template = JSON.parse(await readFile(root + 'packages/cli/examples/starter.world.json', 'utf8'))
  const raw = JSON.stringify({ ...template, simulation: { game: machine, bindings: [] } })
  const registry = createRegistry()
  const req = parseArgv([...args, '-f', 'mill.json', '--locations'], registry, 'check').command
  let reads = 0
  const result = await execute(
    req,
    {
      project: '.',
      permissions: ['read', 'filesystem'],
      read: async () => {
        reads++
        return raw
      },
    },
    registry,
  )
  if (!result.ok) assert.fail(JSON.stringify(result))
  assert.equal(reads, 1)
  const expected = compileGame(machine).failurePaths()
  assert.ok(expected.ok)
  const { report, locations } = JSON.parse(JSON.stringify(result.value))
  assert.deepEqual(report, expected.value)
  const via = report.rules[0].unhandled.find((item: { via?: unknown }) => item.via)
  assert.ok(via)
  const location = locations.find(
    (item: { path: unknown[] }) => JSON.stringify(item.path) === JSON.stringify(via.path),
  )
  assert.deepEqual(location.source.slice(0, 2), ['simulation', 'game'])
  assert.match(raw.slice(location.start.offset, location.end.offset), /divide/)
  assert.equal(cli([...args, '--stdin'], 1, JSON.stringify(template)).error.code, 'world.simulation')
  assert.equal(cli([...args, '--stdin', '--data', 'unused.yaml'], 1, raw).error.code, 'input.conflict')
  assert.equal(
    cli([...args, '--stdin', '--locations', '--pass-through'], 1, raw).error.code,
    'input.conflict',
  )
  assert.equal(cli([...args, '--stdin', '--at', '1s'], 1, raw).error.code, 'option.unknown')
})
