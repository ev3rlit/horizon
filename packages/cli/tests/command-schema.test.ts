import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { z } from 'zod'
import { parseArgv } from '../src/cli.js'
import { createRegistry, execute, operation, operationSchema, responseSchema } from '../src/index.js'
import { workspaceResources } from '../src/workspace.js'
import { cli, processRun, root, scout } from './process.js'
import { project } from './sessions.js'

const sample = JSON.parse(
  readFileSync(root + 'docs/features/verb-first-cli/inspect-scout.command.json', 'utf8'),
)
const env = {
  project: '.',
  permissions: ['read'] as const,
  read: async (): Promise<string> => assert.fail('schema discovery touched the filesystem'),
}

test('a scoped request schema accepts the documented Scout request, aliases and emitted JSON only with the right structure', () => {
  const registry = createRegistry()
  const raw = processRun([
    'get',
    'schema',
    'command',
    '--verb',
    'inspect',
    '--resource',
    'ent',
    '--pass-through',
    '--read-only',
  ])
  assert.equal(raw.status, 0, raw.stderr)
  assert.equal(raw.stderr, '')
  const schema = JSON.parse(raw.stdout)
  assert.deepEqual(schema, operationSchema(registry, 'inspect', 'entity'))
  const accepts = z.fromJSONSchema(schema)
  assert.ok(accepts.safeParse(sample).success)
  const emitted = processRun([...scout, '--emit-command'])
  assert.equal(emitted.status, 0)
  assert.ok(accepts.safeParse(JSON.parse(emitted.stdout)).success)
  assert.ok(accepts.safeParse({ ...sample, resource: { kind: 'entities', id: 'Scout' } }).success)
  for (const diff of [
    { verb: 'get' },
    { protocolVersion: '2' },
    { extra: 1 },
    { resource: { kind: 'entity' } },
    { resource: { kind: 'entity', id: 'bad id' } },
    { resource: { kind: 'component', id: 'Scout' } },
    { arguments: { trace: 1 } },
    { arguments: { danger: true } },
    { context: { ...sample.context, expectedRevision: 'old' } },
  ])
    assert.equal(accepts.safeParse({ ...sample, ...diff }).success, false, JSON.stringify(diff))
})

test('argument conditions keep the same closed or open object after a JSON Schema round trip', () => {
  const registry = createRegistry()
  for (const [verb, resource, initial] of [
    ['inspect', 'entity', { file: 'night.json', tick: 0 }],
    ['get', 'timer', { stdin: true, at: '5s', limit: 3 }],
    ['create', 'trigger', { mode: 'frequency', count: 60 }],
    ['create', 'effect', { mode: 'set', operand: 'fuel', value: 1 }],
    ['query', 'formula', { file: 'night.json', expression: 'reading.json', tick: 1 }],
  ] as const) {
    const args = registry.resolve(verb, resource).op.args
    const converted = z.fromJSONSchema(z.toJSONSchema(args, { io: 'input' }))
    const probe = { ...initial, unregistered: true }
    for (const check of [args, converted]) {
      assert.ok(check.safeParse(initial).success, verb + ' ' + resource)
      assert.equal(check.safeParse(probe).success, false, verb + ' ' + resource)
    }
  }
  for (const open of [true, false]) {
    const shape = {
      now: z.boolean().optional(),
      later: z.boolean().optional(),
      note: z.string().optional(),
    }
    const op = operation({
      verb: 'choose',
      summary: 'Select a time',
      effect: 'read',
      permissions: ['read'],
      args: open ? z.looseObject(shape) : z.strictObject(shape),
      conditions: [{ when: 'now', then: { exclude: ['later'] } }],
      result: z.boolean(),
      run: () => true,
    })
    const check = z.fromJSONSchema(z.toJSONSchema(op.args, { io: 'input' }))
    for (const input of [
      {},
      { now: false },
      { now: true, note: 'day' },
      { later: true },
      { other: 1 },
      { now: true, other: 'day' },
      { now: true, later: false },
    ]) {
      assert.equal(
        check.safeParse(input).success,
        op.args.safeParse(input).success,
        JSON.stringify({ open, input }),
      )
    }
  }
})

test('response schemas cover actual Scout status, located errors and a failed request without an ID', async () => {
  const registry = createRegistry()
  const schema = cli(['get', 'schema', 'response', '--resource', 'entities', '--verb', 'inspect']).value
  assert.deepEqual(schema, operationSchema(registry, 'inspect', 'ent', 'response'))
  const check = z.fromJSONSchema(schema)
  const generic = z.fromJSONSchema(cli(['get', 'schema', 'response']).value)
  const ok = cli(scout)
  const invalid = cli(['inspect', 'entity', 'Scout', '--stdin'], 1, '{"version":')
  assert.ok(invalid.locations.length)
  const unknown = await execute({}, env, registry)
  assert.equal(unknown.requestId, null)
  const nested = cli([...scout.slice(0, -1), 'tomorrow'], 1)
  assert.ok(nested.error.cause)
  for (const response of [ok, invalid, unknown, nested]) {
    assert.ok(responseSchema.safeParse(response).success)
    assert.ok(check.safeParse(response).success, JSON.stringify(response))
    assert.ok(generic.safeParse(response).success)
  }
  for (const response of [
    { ...ok, value: {} },
    { ...ok, requestId: null },
    { ...invalid, error: { code: 'bad' } },
    { ...invalid, locations: [{}] },
    { ...invalid, value: ok.value },
  ]) {
    assert.equal(check.safeParse(response).success, false)
  }
})

test('context fields, session events and IDs are limited to the selected command', async (t) => {
  const registry = createRegistry()
  const send = z.fromJSONSchema(operationSchema(registry, 'send', 'events'))
  const event = parseArgv(
    [
      'send',
      'event',
      'shelter',
      '--session',
      'summit',
      '--expected-revision',
      'old',
      '--entity',
      'Scout',
    ],
    registry,
    'id',
  ).command
  assert.ok(send.safeParse(event).success)
  assert.ok(!send.safeParse({ ...event, context: sample.context }).success)
  const list = z.fromJSONSchema(operationSchema(registry, 'get', 'resources'))
  const req = parseArgv(['get', 'resources'], registry, 'id').command
  assert.ok(list.safeParse(req).success)
  assert.ok(!list.safeParse({ ...req, context: event.context }).success)
  assert.ok(!list.safeParse({ ...req, resource: { ...req.resource, id: 'some' } }).success)
  const { call } = await project(t)
  call(['create', 'session', 'summit', '-f', 'game.yaml', '--replay', 'inputs.json', '--at', '5.5s'])
  const events = call(['watch', 'events', '--session', 'summit']).value.events
  const stream = z.fromJSONSchema(cli(['get', 'schema', 'session-event']).value)
  assert.ok(events.length)
  for (const record of events) assert.ok(stream.safeParse(record).success)
  assert.ok(!stream.safeParse({ ...events[0], sequence: 0 }).success)
})

test('scoped schemas follow runtime extensions, defaults, completion in either order and deregistration without invoking handlers', async () => {
  const registry = createRegistry()
  const remove = registry.register({
    kind: 'station',
    aliases: ['stations'],
    summary: 'Weather stations',
    identifier: z.string().min(1),
    operations: [
      operation({
        verb: 'forecast',
        effect: 'read',
        permissions: ['read'],
        summary: 'Forecast',
        id: 'optional',
        args: z.strictObject({ days: z.int().default(2) }),
        result: z.strictObject({ days: z.int().default(2) }),
        run() {
          assert.fail('handler called')
        },
      }),
    ],
  })
  async function get(...words: string[]) {
    const answer = await execute(parseArgv(words, registry, 'schema').command, env, registry)
    if (!answer.ok) assert.fail(JSON.stringify(answer))
    return answer.value
  }
  const prefix = ['get', 'schema', 'command']
  const complete = ['complete', '--', ...prefix]
  assert.deepEqual(await get(...complete, '--resource', 'stations', '--verb', ''), ['forecast'])
  assert.deepEqual(await get(...complete, '--verb=forecast', '--resource', ''), ['station', 'stations'])
  const args = [...prefix, '--resource', 'station', '--verb', 'forecast']
  const input = operationSchema(registry, 'forecast', 'stations')
  assert.deepEqual(await get(...args), input)
  const accepts = z.fromJSONSchema(input)
  const cmd = parseArgv(['forecast', 'station'], registry, 'example').command
  assert.ok(accepts.safeParse(cmd).success)
  assert.ok(!accepts.safeParse({ ...cmd, resource: { ...cmd.resource, id: 's'.repeat(257) } }).success)
  const schema = operationSchema(registry, 'forecast', 'stations', 'response')
  // z.fromJSONSchema materializes default annotations even on required fields.
  assert.deepEqual(JSON.parse(JSON.stringify(schema)).oneOf[0].properties.value.required, ['days'])
  const result = z.fromJSONSchema(schema)
  const ok = { protocolVersion: '1', requestId: 'example', ok: true }
  assert.ok(!result.safeParse({ ...ok, value: { days: 'two' } }).success)
  assert.ok(result.safeParse({ ...ok, value: { days: 2 } }).success)
  remove()
  assert.deepEqual(await get(...complete, '--verb', 'forecast', '--resource', ''), [])
  assert.throws(() => operationSchema(registry, 'forecast', 'station'))
  const missing = await execute(parseArgv(args, registry, 'gone').command, env, registry)
  if (missing.ok) assert.fail('stale schema')
  assert.equal(missing.error.code, 'resource.unknown')
})

test('all registered operations expose self-contained JSON references for request and response', () => {
  const registry = createRegistry(...workspaceResources)
  for (const resource of registry.list())
    for (const op of resource.operations) {
      for (const side of ['command', 'response'] as const) {
        const doc = operationSchema(registry, op.verb, resource.kind, side)
        assert.equal(doc.$schema, 'https://json-schema.org/draft/2020-12/schema')
        JSON.stringify(doc, (key, value) => {
          if (key === '$ref') {
            assert.match(value, /^#(\/|$)/)
            const target = value
              .split('/')
              .slice(1)
              .reduce(
                (node: Record<string, unknown>, part: string) =>
                  node[part.replaceAll('~1', '/').replaceAll('~0', '~')],
                doc,
              )
            assert.ok(target, [op.verb, resource.kind, side, value].join(' '))
          }
          return value
        })
      }
    }
})

test('invalid schema selectors fail before executing the subject and preserve the error envelope', async () => {
  const registry = createRegistry()
  for (const [args, code] of [
    [['command', '--verb', 'inspect'], 'input.conflict'],
    [['response', '--resource', 'entity'], 'input.conflict'],
    [['game', '--verb', 'inspect', '--resource', 'entity'], 'input.conflict'],
    [['--verb', 'inspect', '--resource', 'entity'], 'input.conflict'],
    [['command', '--verb', 'delete', '--resource', 'entity'], 'command.unsupported'],
    [['command', '--verb', 'inspect', '--resource', 'absent'], 'resource.unknown'],
  ] as const) {
    const answer = await execute(
      parseArgv(['get', 'schema', ...args], registry, 'schema').command,
      env,
      registry,
    )
    if (answer.ok) assert.fail('accepted invalid selector')
    assert.equal(answer.error.code, code)
  }
  assert.equal(
    cli(['get', 'schema', 'response', '--verb', 'send', '--pass-through'], 1).error.code,
    'input.conflict',
  )
})
