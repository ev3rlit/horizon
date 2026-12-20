import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { createRegistry, execute, operation, operationSchema, type Environment } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun } from './process.js'

const registry = createRegistry()
function request(argv: string[], id = 'request') {
  return parseArgv(argv, registry, id).command
}
const meter = ['query', 'meter', '-f', 'sound.yaml', '--pcm', 'sound.raw']
const inlet = ['create', 'port', 'Lamp.gain', '--direction', 'input', '--cadence', 'audio', '--stdin']
const recording = ['create', 'recording', '-f', 'game.yaml', '--at', '1s']
const convert = ['compose', 'measure', 'convert', '--stdin']
const add = ['compose', 'measure', 'sum', '--stdin']
const env: Environment = {
  project: '.',
  permissions: ['read', 'execute', 'filesystem'],
  read: async () => assert.fail('unexpected read'),
  stdin: async () => assert.fail('unexpected stdin'),
}

test('emitting, validating and dispatching an invalid combination all report the same field without opening declarations', async () => {
  const invalid: [string[], string, string][] = [
    [convert, 'input.required', 'to'],
    [[...convert, '--with', 'x.json'], 'input.conflict', 'with'],
    [add, 'input.required', 'with'],
    [[...add, '--to', 'm'], 'input.conflict', 'to'],
    [inlet, 'input.required', 'frequency'],
    [[...meter, '--encoding', 'f32le'], 'input.required', 'sampleRate'],
    [[...meter, '--encoding', 'f32le', '--sample-rate', '4'], 'input.required', 'channels'],
    [[...meter, '--sample-rate', '4'], 'input.conflict', 'sampleRate'],
    [[...recording, '--step', '1s', '--frequency', '2'], 'input.conflict', 'step'],
    [[...recording, '--window', '500ms'], 'input.required', 'frequency'],
  ]
  for (const [argv, code, field] of invalid) {
    const command = request(argv)
    const sent = await execute(command, env, registry)
    const checked = await execute(
      request(['validate', 'command', '--stdin', '--locations']),
      { ...env, stdin: async () => JSON.stringify(command) },
      registry,
    )
    const emitted = cli([...argv, '--emit-command'], 1)
    for (const result of [sent, checked, emitted]) {
      assert.equal(result.ok, false, JSON.stringify(argv))
      assert.equal(result.error.code, code, JSON.stringify(result))
      assert.deepEqual(result.error.path, ['arguments', field])
    }
    assert.ok(!checked.ok)
    assert.equal(checked.locations?.[0].file, '-')
    assert.deepEqual(
      checked.locations?.[0].source,
      Object.hasOwn(command.arguments, field) ? ['arguments', field] : ['arguments'],
    )
  }
})
test('an invalid downstream option set fails the entire pipeline before the upstream file read', async () => {
  let reads = 0
  const first = request(['validate', 'measure', '-f', 'data.yaml', '--pass-through'], 'validate')
  const second = request(convert, 'convert')
  const input = JSON.stringify({ kind: 'everlight.pipeline', version: 1, steps: [first, second] })
  for (const verb of ['validate', 'run']) {
    const result = await execute(
      request([verb, 'pipeline', '--stdin']),
      {
        ...env,
        stdin: async () => input,
        read: async () => {
          reads++
          return '{"kind":"quantity","value":12,"unit":"m"}'
        },
      },
      registry,
    )
    assert.equal(reads, 0)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'input.required')
    assert.deepEqual(result.error.path, ['arguments', 'to'])
    assert.deepEqual(result.observed, { pipeline: { index: 1, requestId: 'convert', completed: [] } })
    assert.deepEqual(result.locations?.[0].source, ['steps', 1, 'arguments'])
  }
})
test('portable schemas and registered argument parsers accept exactly the same flag combinations, including an omitted discriminator', () => {
  const cases: [string[], string[][], string[][]][] = [
    [convert, [['--to', 'K']], [[], ['--to', 'K', '--with', 'b.json']]],
    [add, [['--with', 'second.json']], [[], ['--to', 'K']]],
    [
      meter,
      [
        [],
        ['--encoding', 'document'],
        ['--encoding', 'f32le', '--sample-rate', '24', '--channels', '1'],
      ],
      [
        ['--sample-rate', '1'],
        ['--encoding', 'document', '--channels', '2'],
        ['--encoding', 'f32le'],
      ],
    ],
    [
      inlet,
      [
        ['--frequency', '3'],
        ['--window', '2s', '--frequency', '7'],
      ],
      [[], ['--window', '1s']],
    ],
    [
      recording,
      [[], ['--step', '1s'], ['--frequency', '2', '--window', '1s']],
      [
        ['--window', '1s'],
        ['--step', '1s', '--frequency', '2'],
      ],
    ],
  ]
  for (const [base, accepted, rejected] of cases) {
    const schema = z.fromJSONSchema(operationSchema(registry, base[0], base[1]))
    const { op } = registry.resolve(base[0], base[1])
    for (const flags of [...accepted, ...rejected]) {
      const cmd = request([...base, ...flags])
      assert.equal(schema.safeParse(cmd).success, accepted.includes(flags), JSON.stringify(cmd))
      assert.equal(
        op.args.safeParse(cmd.arguments).success,
        accepted.includes(flags),
        JSON.stringify(cmd),
      )
    }
  }
})
test('help, resource discovery and the executable schema share conditions from one registration', () => {
  const help = cli(['help', 'query', 'meter']).value.commands[0]
  const describe = cli(['describe', 'resource', 'meter']).value.operations.find(
    (op: { verb: string }) => op.verb === 'query',
  )
  assert.deepEqual(help.conditions, describe.conditions)
  assert.deepEqual(help.conditions[0].then.require, ['sampleRate', 'channels'])
  const raw = processRun(['help', 'query', 'meter'])
  assert.equal(raw.status, 0)
  assert.match(raw.stdout, /--encoding f32le.*--sample-rate.*--channels/)
  const { $schema: _, ...nested } = describe.arguments
  assert.deepEqual(nested, operationSchema(registry, 'query', 'meter').properties?.arguments)
})
test('extension rules reject invalid field references and keep a private copy of mutable conditions', async () => {
  const define = (key: string, requires: string[]) =>
    operation({
      verb: 'read',
      summary: 'Load a dataset',
      permissions: ['read'],
      effect: 'read',
      args: z.strictObject({ encoding: z.enum(['text', 'csv']), delimiter: z.string().optional() }),
      conditions: [{ when: key, is: 'csv', then: { require: requires } }],
      result: z.boolean(),
      run: () => true,
    })
  const requires = ['delimiter']
  const read = define('encoding', requires)
  const r = createRegistry({ kind: 'dataset', summary: 'Data', operations: [read] })
  requires.pop()
  const bad = parseArgv(['read', 'dataset', '--encoding', 'csv'], r, 'csv').command
  const response = await execute(bad, env, r)
  assert.ok(!response.ok)
  assert.equal(response.error.code, 'input.required')
  assert.throws(() => define('fake', ['delimiter']))
  assert.throws(() => define('encoding', ['absent']))
  assert.throws(() => define('encoding', ['encoding']))
  assert.throws(() => define('encoding', ['delimiter', 'delimiter']))
})

test('omitted and explicitly false booleans remain distinct in the portable schema', () => {
  const op = operation({
    verb: 'read',
    effect: 'read',
    permissions: ['read'],
    summary: 'Select a view',
    args: z.strictObject({ compact: z.boolean().optional(), columns: z.string().optional() }),
    conditions: [
      {
        when: 'compact',
        is: false,
        then: { require: ['columns'] },
        otherwise: { exclude: ['columns'] },
      },
    ],
    result: z.boolean(),
    run: () => true,
  })
  const json = z.fromJSONSchema(z.toJSONSchema(op.args, { io: 'input' }))
  for (const [args, ok] of [
    [{}, true],
    [{ compact: true }, true],
    [{ compact: false }, false],
    [{ columns: 'x' }, false],
    [{ compact: true, columns: 'x' }, false],
    [{ compact: false, columns: 'x' }, true],
  ] as const) {
    assert.equal(op.args.safeParse(args).success, ok)
    assert.equal(json.safeParse(args).success, ok)
  }
})
test('a conditional discriminator must be explicit and its value must be present in its enum', () => {
  const rule = (encoding: z.ZodType, is?: string) =>
    operation({
      verb: 'read',
      effect: 'read',
      permissions: ['read'],
      summary: 'Load a dataset',
      args: z.strictObject({ encoding, delimiter: z.string().optional() }),
      conditions: [{ when: 'encoding', is, then: { require: ['delimiter'] } }],
      result: z.boolean(),
      run: () => true,
    })
  assert.throws(() => rule(z.enum(['csv', 'tsv']).default('csv'), 'tsv'))
  assert.throws(() => rule(z.enum(['csv', 'tsv']), 'xml'))
  assert.throws(() => rule(z.string(), 'csv'))
})
