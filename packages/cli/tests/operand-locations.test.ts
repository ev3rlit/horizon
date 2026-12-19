import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { cli, root } from './process.js'
import { project } from './sessions.js'
import { createRegistry, execute, type Environment } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import type { Diagnostic } from '../../../src/engine/authoring.js'

const sample = 'packages/cli/examples/'
const domain = sample + 'depot.domain.yaml'
const route = sample + 'home.navigate.yaml'
const ui = sample + 'summit.ui.yaml'
const content = (path: string) => readFile(root + path, 'utf8')
function checkSource(loc: Diagnostic, file: string, text: string, value: string) {
  assert.equal(loc.file, file)
  assert.equal(loc.match, 'exact')
  assert.equal(text.slice(loc.start.offset, loc.end.offset), value)
}

test('navigation compilation and execution locate the exact route operand including a saved domain', async (t) => {
  const { dir, call } = await project(t)
  const base = await content(domain)
  const path = await content(route)
  const bad =
    '# 경로 🧭\r\n' + path.replace('command: bypass', 'command: ghost').replaceAll('\n', '\r\n')
  await writeFile(join(dir, 'domain.yaml'), base)
  await writeFile(join(dir, 'invalid.yaml'), bad)
  call(['create', 'session', 'depot', '-f', 'domain.yaml'])
  for (const args of [
    ['query', 'route', 'Drone', '-f', 'domain.yaml', '--navigation', 'invalid.yaml'],
    ['explain', 'route', 'Drone', '--session', 'depot', '--navigation', 'invalid.yaml'],
    ['compose', 'behavior', 'Drone', '-f', 'invalid.yaml', '--domain', 'domain.yaml'],
  ]) {
    const result = call(args, 1)
    assert.equal(result.error.code, 'behavior.command')
    assert.deepEqual(result.error.path, ['map', 'passages', 2, 'command'])
    checkSource(result.locations[0], 'invalid.yaml', bad, 'ghost')
  }
  const negative = path.replace('cost: 1', 'cost: -1')
  const fail = cli(['query', 'route', 'Drone', '-f', domain, '--navigation', '-'], 1, negative)
  assert.equal(fail.error.code, 'navigation.cost')
  checkSource(fail.locations[0], '-', negative, '-1')
  const missing = call(['query', 'route', 'Drone', '-f', 'domain.yaml', '--navigation', 'x.yaml'], 1)
  assert.deepEqual(missing.error.path, ['arguments', 'navigation'])
  const invalid = base.replace('kind: domain', 'kind: broken')
  const broken = cli(['compose', 'behavior', 'Drone', '-f', route, '--domain', '-'], 1, invalid)
  checkSource(broken.locations[0], '-', invalid, 'broken')
})

test('a second UI document keeps source indexes while the error path uses the assembled tree', async (t) => {
  const { dir, call } = await project(t)
  const left = JSON.stringify([
    { kind: 'panel', id: 'map', children: [] },
    { kind: 'panel', id: 'rest', children: [] },
  ])
  const right = await content(ui)
  await writeFile(join(dir, 'right.yaml'), right)
  const result = call(['compose', 'ui', '--stdin', '--with', 'right.yaml'], 1, left)
  assert.equal(result.error.code, 'schema.invalid')
  assert.deepEqual(result.error.path, [2, 'children', 4, 'id'])
  for (const [offset, id] of ['rest', 'map'].entries()) {
    const d = result.locations.find((x: Diagnostic) => x.path[2] === 4 + offset)
    checkSource(d, 'right.yaml', right, id)
    assert.deepEqual(d.source, [0, 'children', 4 + offset, 'id'])
  }
  const invalid = right.replace('camp.shelter', 'invalid()')
  checkSource(call(['validate', 'ui', '--stdin'], 1, invalid).locations[0], '-', invalid, 'invalid()')
  const keys = '[{"kind":"key","code":"Tab"},{"kind":"key","code":"Unknown"}]'
  const error = cli(['simulate', 'ui', '-f', ui, '--actions', '-'], 1, keys)
  assert.deepEqual(error.error.path, ['actions', 1, 'code'])
  checkSource(error.locations[0], '-', keys, '"Unknown"')
  assert.deepEqual(error.locations[0].source, [1, 'code'])
  const header = await content(sample + 'starter.world.json')
  const world = JSON.parse(header)
  world.seed = 'wrong'
  const text = JSON.stringify(world)
  const background = cli(['inspect', 'ui', '-f', ui, '--world', '-'], 1, text)
  checkSource(background.locations[0], '-', text, '"wrong"')
})

test('domain, layout, second panel and action operands accept one stdin and refuse ambiguity before reads', async () => {
  const base = await content(domain)
  const args = ['compose', 'behavior', 'Drone', '-f', route, '--domain']
  const policy = cli([...args, '-'], 0, base).value
  assert.deepEqual(policy, cli([...args, domain]).value)
  const beacon = sample + 'beacon.behavior.yaml'
  const target = sample + 'beacon.domain.yaml'
  const spec = await content(target)
  for (const verb of ['validate', 'compile', 'simulate']) {
    const setup = [verb, 'behavior', '-f', beacon, '--domain']
    assert.deepEqual(cli([...setup, '-'], 0, spec).value, cli([...setup, target]).value)
  }
  const keys = sample + 'summit.ui-actions.yaml'
  const simulate = ['simulate', 'ui', '-f', ui, '--actions']
  assert.deepEqual(cli([...simulate, '-'], 0, await content(keys)).value, cli([...simulate, keys]).value)
  assert.equal(cli(['compose', 'ui', '-f', ui, '--with', '-'], 0, '[]').value.length, 1)
  const registry = createRegistry()
  let reads = 0
  const env: Environment = {
    project: '.',
    permissions: ['read', 'filesystem', 'execute'],
    async read() {
      reads++
      return ''
    },
    async stdin() {
      reads++
      return ''
    },
  }
  for (const argv of [
    ['compose', 'ui', '--stdin', '--with', '-'],
    ['simulate', 'ui', '-f', ui, '--world', '-', '--actions', '-'],
    ['query', 'route', 'Drone', '--stdin', '--navigation', '-'],
    ['compose', 'behavior', 'Drone', '--stdin', '--domain', '-'],
    ['simulate', 'behavior', '--stdin', '--domain', '-'],
    ['compile', 'behavior', '--stdin', '--domain', '-'],
  ]) {
    const response = await execute(parseArgv(argv, registry, 'conflict').command, env, registry)
    assert.ok(!response.ok)
    assert.equal(response.error.code, 'input.conflict')
    assert.equal(reads, 0)
  }
})
