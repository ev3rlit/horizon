import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import { createRegistry, execute, operation, type Environment, type Command } from '../src/index.js'
import {
  game,
  entity,
  fail,
  component,
  at,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, expedition, root, processRun, replay, scout } from './process.js'
import { project } from './sessions.js'

const step = (
  requestId: string,
  verb: string,
  kind: string,
  args: Command['arguments'],
  id?: string,
): Command => ({
  protocolVersion: '1',
  requestId,
  verb,
  resource: { kind, ...(id && { id }) },
  arguments: args,
  context: { mode: 'headless', project: '.' },
})
const flow = (...steps: Command[]) => ({ kind: 'everlight.pipeline', version: 1, steps })
const check = step('check', 'validate', 'games', { file: expedition, passThrough: true })
const compile = step('compile', 'compile', 'game', { stdin: true, passThrough: true })
const inspect = step('read', 'inspect', 'ent', { stdin: true, replay, at: '5.5s' }, 'Scout')
const run = step('compare', 'run', 'pipeline', { stdin: true })

test('validated command steps run like a real shell pipe and the SDK', async () => {
  const input = JSON.stringify(flow(check, compile, inspect))
  const args = ['pipeline', '--stdin', '--request-id', 'compare', '--read-only']
  const report = cli(['validate', ...args], 0, input).value
  assert.equal(report.valid, true)
  assert.deepEqual(
    report.pipeline.steps.map((c: Command) => c.resource.kind),
    ['game', 'game', 'entity'],
  )
  assert.deepEqual(report.permissions, ['read', 'filesystem', 'execute'])
  const shell = execFileSync(
    'bash',
    [
      '-euo',
      'pipefail',
      '-c',
      [
        'function invoke_everlight() { "$NODE" --import tsx packages/cli/src/main.ts "$@"; }',
        'invoke_everlight validate game -f works/expedition.compose.yaml --pass-through |',
        'invoke_everlight compile game --stdin --pass-through |',
        'invoke_everlight inspect entity Scout --stdin --replay works/expedition.replay.json --at 5.5s --json',
      ].join('\n'),
    ],
    { cwd: root, env: { ...process.env, NODE: process.execPath }, encoding: 'utf8' },
  )
  const expected = JSON.parse(shell).value
  assert.deepEqual(expected, cli(scout).value)
  const response = cli(['run', ...args], 0, input)
  assert.deepEqual(response.value, { completed: ['check', 'compile', 'read'], result: expected })
  assert.deepEqual(
    response,
    await execute(run, localEnvironment('.', { stdin: async () => input }), createRegistry()),
  )
  const schema = cli(['get', 'schema', 'pipeline']).value
  assert.equal(schema.properties.steps.maxItems, 64)
})

test('emitted commands and pipeline fragments are composable on either side, with one owner of stdin', async (t) => {
  const { dir, flags, call } = await project(t)
  const emit = async (name: string, args: string[]) => {
    const proc = processRun([...args, ...flags, '--request-id', name, '--emit-command'])
    assert.equal(proc.status, 0, proc.stdout || proc.stderr)
    await writeFile(join(dir, name + '.json'), proc.stdout)
    return JSON.parse(proc.stdout)
  }
  const first = await emit('check', ['validate', 'game', '--stdin', '--pass-through'])
  const second = await emit('compile', ['compile', 'game', '-f', '-', '--pass-through'])
  const last = await emit('report', [
    'inspect',
    'entity',
    'Scout',
    '--stdin',
    '--at',
    '5.5s',
    '--replay',
    'inputs.json',
  ])
  const compose = (a: string, b: string) =>
    processRun(['compose', 'pipeline', '-f', a, '--with', b, '--pass-through', ...flags])
  const left = compose('check.json', 'compile.json')
  assert.equal(left.status, 0, left.stdout || left.stderr)
  assert.deepEqual(JSON.parse(left.stdout), flow(first, second))
  await writeFile(join(dir, 'left.json'), left.stdout)
  await writeFile(join(dir, 'right.yaml'), stringify(flow(second, last)))
  assert.deepEqual(
    JSON.parse(compose('left.json', 'report.json').stdout),
    JSON.parse(compose('check.json', 'right.yaml').stdout),
  )
  const source = await readFile(join(dir, 'game.yaml'), 'utf8')
  const out = processRun(['run', 'pipeline', '-f', 'left.json', '--pass-through', ...flags], source)
  assert.equal(out.status, 0, out.stdout || out.stderr)
  assert.deepEqual(JSON.parse(out.stdout), call(['compile', 'game', '-f', 'game.yaml']).value)
  const complete = call(
    ['compose', 'pipeline', '-f', 'left.json', '--with', '-'],
    0,
    JSON.stringify(last),
  ).value
  await writeFile(join(dir, 'all.json'), JSON.stringify(complete))
  assert.equal(
    call(['run', 'pipeline', '-f', 'all.json'], 0, source).value.result.status.values.speed,
    3.2,
  )
  assert.equal(
    call(['run', 'pipeline', '--stdin'], 1, JSON.stringify(complete)).error.code,
    'input.conflict',
  )
  const failure = call(['run', 'pipeline', '-f', 'all.json', '--pass-through'], 1, source)
  assert.equal(failure.error.code, 'pipeline.output')
})

test('invalid later requests are rejected before reading a game or invoking any step', async () => {
  const registry = createRegistry()
  const env: Environment = {
    project: '.',
    permissions: ['read', 'execute', 'filesystem', 'control', 'edit'],
    read: async () => {
      throw Error('unexpected read')
    },
  }
  const cases: [Command, string][] = [
    [{ ...inspect, context: { ...inspect.context, project: 'other' } }, 'context.project'],
    [{ ...inspect, arguments: { stdin: true, unused: true } }, 'schema.invalid'],
    [{ ...inspect, requestId: 'check' }, 'pipeline.duplicate'],
    [{ ...inspect, arguments: { file: expedition } }, 'pipeline.input'],
    [{ ...inspect, arguments: { file: expedition, stdin: true } }, 'input.conflict'],
    [step('write', 'create', 'session', { stdin: true }, 'mutate'), 'pipeline.effect'],
    [step('loop', 'run', 'pipelines', { stdin: true }), 'pipeline.nested'],
    [
      { ...step('watch', 'watch', 'events', {}), context: { ...check.context, session: 'live' } },
      'pipeline.stream',
    ],
  ]
  for (const [last, code] of cases) {
    let reads = 0
    const response = await execute(
      run,
      {
        ...env,
        read: async () => {
          reads++
          return ''
        },
        stdin: async () => JSON.stringify(flow(check, last)),
      },
      registry,
    )
    assert.equal(reads, 0)
    assert.ok(!response.ok)
    assert.equal(response.error.code, code)
    assert.equal(response.locations?.[0].file, '-')
    assert.deepEqual(response.locations?.[0].source.slice(0, 2), ['steps', 1])
  }
  const denied = await execute(
    { ...run, verb: 'validate' },
    {
      ...env,
      permissions: ['read', 'filesystem'],
      stdin: async () => JSON.stringify(flow(check, inspect)),
    },
    registry,
  )
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  const broken = flow({ ...check, arguments: { file: expedition } }, inspect)
  const got = cli(['run', 'pipeline', '--stdin'], 1, JSON.stringify(broken))
  assert.equal(got.error.code, 'pipeline.output')
  assert.deepEqual(got.locations[0].source, ['steps', 0, 'arguments'])
})

test('a failed step retains its own source, partial result and ID while downstream steps stay idle', async () => {
  const reads: string[] = []
  const input = flow(check, compile, inspect)
  const source = 'version: 1\ncompose:\n  - use: missingFeature\n    options: {}\n'
  const result = await execute(
    run,
    {
      ...localEnvironment('.'),
      read: async (name) => {
        reads.push(name)
        return source
      },
      stdin: async () => JSON.stringify(input),
    },
    createRegistry(),
  )
  assert.ok(!result.ok)
  assert.deepEqual(reads, [expedition])
  assert.equal(result.locations?.[0].file, expedition)
  assert.deepEqual(result.observed, { pipeline: { index: 0, requestId: 'check', completed: [] } })
  const direct = cli(['validate', 'game', '--stdin'], 1, source)
  assert.deepEqual(result.error, direct.error)
  const failing = step('validate-bundle', 'validate', 'catalog', { stdin: true })
  const wrong = cli(['run', 'pipeline', '--stdin'], 1, JSON.stringify(flow(check, failing)))
  assert.equal(wrong.error.code, 'schema.invalid')
  assert.equal(wrong.locations[0].file, '-')
  assert.deepEqual(wrong.observed.pipeline, {
    index: 1,
    requestId: 'validate-bundle',
    completed: ['check'],
  })
})

test('the real stopped frame and cause survive a downstream execution error', async () => {
  const source = game(entity('Gate', component('open', 0), when(at(seconds(1)), fail('gate.locked'))))
  const load = step('load', 'compile', 'game', { file: 'gate.json', passThrough: true })
  const read = step('gate', 'inspect', 'entity', { stdin: true, at: '1s' }, 'Gate')
  const result = await execute(
    run,
    {
      project: '.',
      permissions: ['read', 'execute', 'filesystem'],
      read: async () => JSON.stringify(source),
      stdin: async () => JSON.stringify(flow(load, read)),
    },
    createRegistry(),
  )
  assert.ok(!result.ok)
  const direct = cli(['inspect', 'entity', 'Gate', '--stdin', '--at', '1s'], 1, JSON.stringify(source))
  assert.deepEqual(result.error, direct.error)
  assert.deepEqual(result.observed, {
    pipeline: { index: 1, requestId: 'gate', completed: ['load'] },
    step: direct.observed,
  })
  assert.equal(result.locations?.[0].file, '-')
})

test('replacing a later operation, conditional write privileges, cancellation and oversized links fail closed', async () => {
  for (const mode of ['replace', 'write', 'cancel', 'limit']) {
    const abort = new AbortController()
    const command = step('input', 'get', 'sample', { passThrough: true })
    const target = step('out', 'get', 'document-length', { stdin: true })
    const input = JSON.stringify(flow(command, target))
    let writes = 0,
      reads = 0,
      called = 0
    const registry = createRegistry()
    const extra = () =>
      registry.register({
        kind: 'document-length',
        summary: 'Document length',
        operations: [
          operation({
            verb: 'get',
            effect: 'read',
            permissions: ['read'],
            argumentPermissions: mode === 'write' ? { stdin: ['edit'] } : undefined,
            args: z.strictObject({ stdin: z.boolean() }),
            summary: 'Return length',
            result: z.number(),
            async run({ env }) {
              called++
              return (await env.stdin!()).length
            },
          }),
        ],
      })
    const remove = extra()
    registry.register({
      kind: 'sample',
      summary: 'Sample',
      operations: [
        operation({
          verb: 'get',
          effect: 'read',
          permissions: ['read'],
          args: z.strictObject({ passThrough: z.boolean() }),
          summary: 'Return text',
          result: z.string(),
          run() {
            reads++
            if (mode === 'replace') {
              remove()
              extra()
            }
            if (mode === 'cancel') abort.abort()
            return mode === 'limit' ? '눈'.repeat(1_400_000) : 'snow'
          },
        }),
      ],
    })
    const answer = await execute(
      run,
      {
        project: '.',
        permissions: ['read', 'filesystem', 'edit', 'execute'],
        signal: abort.signal,
        stdin: async () => input,
        read: async () => '',
        documents: {
          revision: () => '',
          check: async () => {},
          commit: async () => {
            writes++
          },
        },
      },
      registry,
    )
    assert.ok(!answer.ok)
    assert.equal(
      answer.error.code,
      mode === 'write'
        ? 'permission.denied'
        : mode === 'replace'
          ? 'pipeline.changed'
          : mode === 'cancel'
            ? 'command.cancelled'
            : 'input.limit',
    )
    assert.equal(reads, Number(mode !== 'write'))
    assert.equal(called, 0)
    assert.equal(writes, 0)
  }
})

test('an extension participates in the same preflight, forwarding and single-consumer checks', async () => {
  let calls = 0
  const registry = createRegistry({
    kind: 'feature-count',
    summary: 'Count features',
    operations: [
      operation({
        verb: 'inspect',
        summary: 'Read one complete document',
        effect: 'read',
        permissions: ['read'],
        args: z.strictObject({ stdin: z.literal(true), ignore: z.boolean().optional() }),
        result: z.number(),
        async run({ env }, args) {
          calls++
          return args.ignore ? 0 : JSON.parse(await env.stdin!()).compose.length
        },
      }),
    ],
  })
  const measure = step('measure', 'inspect', 'feature-count', { stdin: true })
  const invoke = (last: Command) =>
    execute(
      run,
      localEnvironment('.', { stdin: async () => JSON.stringify(flow(check, last)) }),
      registry,
    )
  const answer = await invoke(measure)
  assert.ok(answer.ok)
  assert.deepEqual(answer.value, { completed: ['check', 'measure'], result: 2 })
  const idle = await invoke({ ...measure, arguments: { stdin: true, ignore: true } })
  assert.ok(!idle.ok)
  assert.equal(idle.error.code, 'pipeline.unused')
  assert.equal(calls, 2)
})
