import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { createRegistry, execute, operation, type Command, type Environment } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun } from './process.js'

const prefix = 'packages/cli/examples/'
const domain = prefix + 'depot.domain.yaml'
const map = prefix + 'home.navigate.yaml'
function request(id: string, argv: string[]): Command {
  return parseArgv(argv, createRegistry(), id).command
}
const pipe = (...steps: Command[]) => JSON.stringify({ kind: 'everlight.pipeline', version: 1, steps })
const main = request('compile', ['compile', 'domain', '-f', domain, '--pass-through'])
const build = request('return', [
  'compose',
  'behavior',
  'Drone',
  '-f',
  map,
  '--domain',
  '-',
  '--otherwise',
  'land',
  '--pass-through',
])
const fly = request('fly', ['simulate', 'behavior', '--stdin', '--domain', domain])
test('registered secondary sources accept prior pipeline output and expose their exact contract', () => {
  const link = pipe(main, build, fly)
  const result = cli(['run', 'pipeline', '--stdin', '--read-only'], 0, link).value
  assert.deepEqual(result.completed, ['compile', 'return', 'fly'])
  const explicit = processRun([
    'compose',
    'behavior',
    'Drone',
    '-f',
    map,
    '--domain',
    domain,
    '--otherwise',
    'land',
    '--pass-through',
  ])
  assert.equal(explicit.status, 0)
  assert.deepEqual(
    result.result,
    cli(['simulate', 'behavior', '--stdin', '--domain', domain], 0, explicit.stdout).value,
  )
  const schema = cli(['get', 'schema', 'command', '--verb', 'compose', '--resource', 'behavior']).value
  assert.equal(schema.properties.arguments.properties.domain['x-everlight-stdin'], true)
  const ui = cli(['get', 'schema', 'command', '--verb', 'simulate', '--resource', 'ui']).value.properties
    .arguments.properties
  assert.equal(ui.world['x-everlight-stdin'], true)
  assert.equal(ui.actions['x-everlight-stdin'], true)
  const marker = cli(['get', 'schema', 'command', '--verb', 'create', '--resource', 'entity']).value
  assert.equal(marker.properties.arguments.properties.with['x-everlight-stdin'], undefined)
  const extra = request('more', ['compose', 'ui', '-f', prefix + 'summit.ui.yaml', '--with', '-'])
  const first = request('one', ['validate', 'ui', '-f', prefix + 'summit.ui.yaml', '--pass-through'])
  const duplicate = cli(['run', 'pipeline', '--stdin'], 1, pipe(first, extra))
  assert.equal(duplicate.error.code, 'schema.invalid')
  assert.equal(duplicate.locations[0].file, '-')
  assert.deepEqual(duplicate.locations[0].source, [0, 'id'])
  assert.deepEqual(duplicate.observed.pipeline.completed, ['one'])
})
test('preflight and saved requests refuse two consumers before any secondary file is read', async () => {
  const ambiguous = { ...build, arguments: { domain: '-', stdin: true, passThrough: true } }
  const invalid = cli(['validate', 'command', '--stdin'], 1, JSON.stringify(ambiguous))
  assert.equal(invalid.error.code, 'input.conflict')
  assert.deepEqual(invalid.error.path, ['arguments', 'domain'])
  const emitted = cli(['compose', 'behavior', 'Drone', '--stdin', '--domain', '-', '--emit-command'], 1)
  assert.equal(emitted.error.code, 'input.conflict')
  const absent = { ...build, arguments: { file: 'absent.yaml', domain: '-' } }
  assert.equal(cli(['--request', '-'], 1, JSON.stringify(absent)).error.code, 'input.conflict')
  const takesBoth = request('input', [
    'simulate',
    'ui',
    '-f',
    'missing.yaml',
    '--world',
    '-',
    '--actions',
    '-',
  ])
  const registry = createRegistry()
  let reads = 0
  for (const [steps, index] of [
    [[main, takesBoth], 1],
    [[absent], 0],
  ] as const) {
    const env: Environment = {
      project: '.',
      permissions: ['read', 'execute', 'filesystem'],
      async read() {
        reads++
        return ''
      },
      async stdin() {
        return pipe(...steps)
      },
    }
    const response = await execute(request('test', ['run', 'pipeline', '--stdin']), env, registry)
    assert.ok(!response.ok)
    assert.equal(response.error.code, 'input.conflict')
    if (index) assert.deepEqual(response.locations?.[0].source, ['steps', 1, 'arguments', 'actions'])
    assert.equal(reads, 0)
  }
})

test('a host extension declares exactly which named string reads stdin and cannot consume a literal dash', async () => {
  const registry = createRegistry({
    kind: 'parcel',
    summary: 'Parcel',
    operations: [
      operation({
        verb: 'create',
        effect: 'read',
        permissions: ['read'],
        summary: 'A parcel',
        args: z.strictObject({ passThrough: z.boolean() }),
        result: z.string(),
        run: () => 'Summit',
      }),
      operation({
        verb: 'inspect',
        effect: 'read',
        permissions: ['read'],
        summary: 'Read one label',
        args: z.strictObject({
          label: z.string().meta({ 'x-everlight-stdin': true }).optional(),
          note: z.string(),
        }),
        result: z.string(),
        async run({ env }, args) {
          return args.label === '-' ? JSON.parse(await env.stdin!()) : args.note
        },
      }),
    ],
  })
  const step = (id: string, verb: string, args: Command['arguments']): Command => ({
    ...main,
    requestId: id,
    verb,
    resource: { kind: 'parcel' },
    arguments: args,
  })
  const start = step('a', 'create', { passThrough: true })
  const host: Environment = {
    project: '.',
    permissions: ['read', 'filesystem', 'execute'],
    async read() {
      return ''
    },
  }
  for (const label of ['-', 'file']) {
    const end = step('b', 'inspect', { label, note: '-' })
    const result = await execute(
      request('p', ['run', 'pipeline', '--stdin']),
      { ...host, stdin: async () => pipe(start, end) },
      registry,
    )
    if (label === '-') {
      assert.ok(result.ok)
      assert.deepEqual(result.value, { completed: ['a', 'b'], result: 'Summit' })
    } else {
      assert.ok(!result.ok)
      assert.equal(result.error.code, 'pipeline.input')
    }
  }
})
