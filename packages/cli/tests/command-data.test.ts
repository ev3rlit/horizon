import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { createRegistry, execute, operation, type Environment } from '../src/index.js'
import { cli } from './process.js'

function example() {
  const invocations: string[] = []
  const env: Environment = {
    project: '.',
    permissions: ['read'],
    checkProject: async () => {
      invocations.push('project')
    },
    read: async () => {
      invocations.push('read')
      return ''
    },
  }
  const command = {
    protocolVersion: '1',
    requestId: 'weather-5',
    verb: 'get',
    resource: { kind: 'forecast' },
    arguments: { sample: { rain: 0 } },
    context: { project: '.', mode: 'headless' },
  }
  const registry = createRegistry({
    kind: 'forecast',
    summary: 'Weather',
    operations: [
      operation({
        verb: 'get',
        effect: 'read',
        permissions: ['read'],
        summary: 'Fetch a forecast',
        args: z.strictObject({ sample: z.json() }),
        result: z.json(),
        run: (_, args) => {
          invocations.push('handler')
          return args.sample
        },
      }),
    ],
  })
  return { invocations, registry, env, command }
}

test('reading an SDK request never evaluates a request ID, arguments or nested accessor', async () => {
  const { invocations, registry, env, command } = example()
  const access = () => {
    invocations.push('getter')
    throw Error('must not evaluate')
  }
  for (const [subject, key, id] of [
    [{ ...command }, 'requestId', null],
    [{ ...command }, 'arguments', command.requestId],
    [{ ...command, arguments: { sample: {} } }, 'rain', command.requestId],
  ] as const) {
    Object.defineProperty(key === 'rain' ? subject.arguments.sample : subject, key, {
      get: access,
      enumerable: true,
    })
    const result = await execute(subject, env, registry)
    assert.ok(!result.ok)
    assert.equal(result.requestId, id)
    assert.equal(result.error.code, 'command.data')
    assert.deepEqual(result.error.path, key === 'rain' ? ['arguments', 'sample', 'rain'] : [key])
  }
  assert.deepEqual(invocations, [])
})

test('SDK declarations must be finite JSON data with own values and explicit array elements', async () => {
  const { invocations, registry, env, command } = example()
  const cycle: Record<string, unknown> = {}
  cycle.link = cycle
  const hidden = Object.defineProperty({}, 'rain', { value: 1, enumerable: false })
  const symbol = { [Symbol('rain')]: 1 }
  const inherited = Object.create(command)
  for (const raw of [
    inherited,
    { ...command, context: Object.create(command.context) },
    ...[
      cycle,
      symbol,
      hidden,
      undefined,
      NaN,
      Infinity,
      10n,
      new Date(),
      new Map(),
      () => 42,
      new Array(4),
      Object.assign([0], { extra: true }),
      JSON.parse('{"__proto__":{}}'),
    ].map((sample) => ({ ...command, arguments: { sample } })),
  ]) {
    const response = await execute(raw, env, registry)
    assert.ok(!response.ok)
    assert.equal(response.error.code, 'command.data')
    assert.doesNotThrow(() => JSON.stringify(response))
  }
  assert.deepEqual(invocations, [])
  const nested = Object.freeze(Object.assign(Object.create(null), { rain: 2 }))
  const accepted = await execute(
    Object.freeze({ ...command, arguments: { sample: [nested, nested] } }),
    env,
    registry,
  )
  assert.ok(accepted.ok)
  assert.deepEqual(accepted.value, [{ rain: 2 }, { rain: 2 }])
  assert.deepEqual(invocations, ['project', 'handler'])
})
test('oversized or deeply recursive data stops before the command schema or any host call', async () => {
  const { invocations, registry, env, command } = example()
  let deep: unknown = 'base'
  for (let i = 0; i < 90; i++) deep = [deep]
  for (const sample of [deep, Array(250001).fill(0)]) {
    const result = await execute({ ...command, arguments: { sample } }, env, registry)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'command.limit')
    assert.equal(result.requestId, command.requestId)
    assert.doesNotThrow(() => JSON.stringify(result))
  }
  assert.deepEqual(invocations, [])
})
test('file requests and preflight cannot silently discard a forbidden own key', () => {
  const raw =
    '{"protocolVersion":"1","requestId":"f","verb":"version","resource":{"kind":"cli"},"arguments":{"__proto__":{}},"context":{"mode":"headless","project":"."}}'
  for (const args of [
    ['--request', '-'],
    ['validate', 'command', '--stdin'],
  ]) {
    const result = cli(args, 1, raw)
    assert.equal(result.error.code, 'command.data')
    assert.deepEqual(result.error.path, ['arguments', '__proto__'])
    if (args[0] === '--request') assert.equal(result.requestId, 'f')
  }
})
