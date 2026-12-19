import assert from 'node:assert/strict'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'
import manifest from '../package.json' with { type: 'json' }
import { createRegistry, describeOperation, operation, type Environment } from '../src/index.js'
import { help, parseArgv, runCli } from '../src/cli.js'
import { workspaceResources } from '../src/workspace.js'
import { cli, processRun } from './process.js'

const registry = createRegistry(...workspaceResources)

test('version and help use the installed name and only supported syntax', () => {
  const output = cli(['version']).value
  assert.equal(output.version, manifest.version)
  assert.equal(output.name, manifest.name)
  assert.equal(output.engine, manifest.dependencies['everlight-engine'])
  assert.deepEqual(cli(['--version']).value, output)
  assert.deepEqual(cli(['-V']).value, output)
  assert.equal(processRun(['version']).stdout.trim(), 'everlight ' + manifest.version)
  const overview = processRun(['--help'])
  assert.equal(overview.status, 0)
  assert.match(overview.stdout, /everlight <verb> <resource>/)
  assert.match(overview.stdout, /inspect.*entity/)
  assert.ok(overview.stdout.trim().split('\n').length < 70)
  const detail = cli(['help', 'inspect', 'entities']).value
  assert.deepEqual(detail, cli(['inspect', 'entity', '--help']).value)
  assert.equal(detail.commands[0].usage, 'everlight inspect entity <id>')
  assert.equal(detail.commands[0].session, 'optional')
  assert.equal(detail.global.includes('--session'), true)
  assert.equal(detail.global.includes('--expected-revision'), false)
  const options = processRun(['help', 'set', 'feature']).stdout
  assert.match(options, /--expected-revision/)
  assert.match(options, /edit/)
  assert.match(options, /510m/)
  assert.equal(cli(['help', '--help'], 1).error.code, 'option.duplicate')
})
test('registry help, input and output contracts agree across all modules and defaults', () => {
  for (const resource of registry.list()) {
    for (const op of resource.operations) {
      const line = help(registry, [op.verb, resource.kind]).commands[0]
      assert.equal(line.effect, op.effect)
      assert.deepEqual(line.permissions, op.permissions)
      assert.equal(line.options.length, Object.keys(op.args.shape).length)
      const description = describeOperation(op)
      assert.doesNotThrow(() => JSON.stringify(description))
      assert.deepEqual(description.arguments, z.toJSONSchema(op.args, { io: 'input' }))
      assert.deepEqual(description.result, z.toJSONSchema(op.result, { io: 'output' }))
      if (op.defaultResource)
        assert.equal(parseArgv([op.verb], registry, 'default').command.resource.kind, resource.kind)
    }
  }
  const extension = operation({
    verb: 'show',
    effect: 'read',
    permissions: ['read'],
    summary: 'test defaults',
    args: z.strictObject({ limit: z.int().default(3) }),
    result: z.strictObject({ limit: z.int().default(3) }),
    run: () => ({}),
  })
  assert.deepEqual(describeOperation(extension).result.required, ['limit'])
  assert.equal(describeOperation(extension).arguments.required, undefined)
})
test('early parse errors keep a single valid request ID and the requested machine format', () => {
  for (const [args, code] of [
    [['inspect', 'missing', '--request-id', 'ticket'], 'resource.unknown'],
    [['dock', 'entity', '--request-id=ticket'], 'command.unsupported'],
    [['get', 'resources', '--not-a-flag', '--request-id=ticket'], 'option.unknown'],
    [['get', 'entities', '--limit', '0x10', '--request-id', 'ticket'], 'option.number'],
    [['get', 'entities', '--limit', '  ', '--request-id=ticket'], 'option.number'],
    [['get', 'entities', '--limit=1e400', '--request-id=ticket'], 'option.number'],
    [['get', 'resources', '--request-id=ticket', '--timeout', '0'], 'schema.invalid'],
    [['get', 'resources', '--request-id=ticket', '--json'], 'option.duplicate'],
  ] as const) {
    const response = cli([...args], 1)
    assert.equal(response.error.code, code)
    assert.equal(response.requestId, 'ticket')
  }
  const yaml = processRun(['get', 'missing', '--format=yaml', '--request-id', 'yaml-1'])
  assert.equal(yaml.status, 1)
  assert.equal(yaml.stderr, '')
  assert.equal(parse(yaml.stdout).requestId, 'yaml-1')
  const stream = processRun(['get', 'resources', '--format', 'ndjson', '--request-id=stream-1'])
  assert.equal(stream.stdout, '')
  assert.equal(JSON.parse(stream.stderr).requestId, 'stream-1')
  const duplicate = cli(['get', 'resources', '--request-id', 'a', '--request-id=b'], 1)
  assert.equal(duplicate.error.code, 'option.duplicate')
  assert.notEqual(duplicate.requestId, 'a')
  assert.notEqual(duplicate.requestId, 'b')
})
test('an SDK host with methods and private fields retains its project scope and permissions', async () => {
  class Host implements Environment {
    #calls: string[] = []
    project = '.'
    permissions = ['read', 'filesystem', 'execute'] as const
    async checkProject() {
      this.#calls.push('check')
    }
    async read(file: string) {
      this.#calls.push(file)
      return '{"version":1,"entities":[],"systems":[]}'
    }
    get calls() {
      return this.#calls
    }
  }
  const host = new Host()
  const response = await runCli(
    ['validate', 'game', '-f', 'sample.json', '--read-only', '--json'],
    registry,
    'sdk',
    () => host,
  )
  assert.equal(response.code, 0, response.stdout)
  assert.deepEqual(host.calls, ['check', 'sample.json'])
  const failed = await runCli(
    ['create', 'session', 'attempt', '-f', 'sample.json', '--json'],
    registry,
    'sdk',
    () => host,
  )
  assert.equal(JSON.parse(failed.stdout).error.code, 'permission.denied')
  assert.deepEqual(host.calls, ['check', 'sample.json'])
})
