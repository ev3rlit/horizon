import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { entry, processRun, root } from './process.js'
import { pin, project } from './sessions.js'

const watch = ['watch', 'events', '--session', 'summit']
const wire = ['--format', 'ndjson']
const lines = (text: string) =>
  text
    .trimEnd()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
const registry = createRegistry()
test('structured SDK results, one JSON report and NDJSON contain the same ordered committed observations', async (t) => {
  const { dir, call, create, flags, content } = await project(t)
  const first = call(create).value
  const original = await content()
  const { command } = parseArgv([...watch, ...flags], registry, 'watch-1')
  const direct = await execute(command, localEnvironment(dir), registry)
  const report = call([...watch, '--request-id', 'watch-1'])
  assert.deepEqual(direct, report)
  const raw = processRun([...watch, ...flags, ...wire])
  assert.equal(raw.status, 0)
  assert.equal(raw.stderr, '')
  const events = lines(raw.stdout)
  assert.deepEqual(events, report.value.events)
  assert.deepEqual(
    events.map((item) => item.sequence),
    Array.from({ length: first.latest }, (_, i) => i + 1),
  )
  assert.equal(events.at(-1).event, 'session.created')
  assert.equal(events.at(-1).session, 'summit')
  const page = call([...watch, '--limit', '2']).value
  const rest = call([...watch, '--after', String(page.cursor)]).value
  assert.deepEqual([...page.events, ...rest.events], events)
  assert.equal(rest.cursor, first.latest)
  assert.deepEqual(call([...watch, '--after', String(first.latest)]).value.events, [])
  assert.equal(call([...watch, '--after', String(first.latest + 1)], 1).error.code, 'cursor.future')
  assert.equal(call([...watch, '--filter', 'effect.*']).value.events[0].event, 'effect.apply')
  assert.equal(call([...watch, '--filter', '*.*( )'], 1).error.code, 'schema.invalid')
  assert.equal(call(['watch', 'events'], 1).error.code, 'context.session')
  assert.equal(call(['step', 'session', 'summit', '--at', '5.5s', '--dry-run']).value.applied, false)
  assert.equal(await content(), original)
  const invalid = processRun([
    'step',
    'session',
    'summit',
    ...flags,
    '--at',
    '5.5s',
    ...pin(first.revision),
    ...wire,
  ])
  assert.equal(invalid.status, 1)
  assert.equal(invalid.stdout, '')
  assert.equal(JSON.parse(invalid.stderr).error.code, 'format.unsupported')
  assert.equal(await content(), original)
})
test('two independent processes follow a committed step and return only the matching events', async (t) => {
  const { call, create, flags } = await project(t)
  const first = call(create).value
  const child = spawn(
    process.execPath,
    [
      ...entry,
      ...watch,
      ...flags,
      ...wire,
      '--follow',
      '--filter',
      'session.*',
      '--limit',
      '2',
      '--timeout',
      '6000',
    ],
    { cwd: root, timeout: 10000 },
  )
  t.after(() => {
    if (child.exitCode === null) child.kill('SIGKILL')
  })
  const done = once(child, 'close')
  let output = '',
    error = ''
  child.stdout.on('data', (chunk) => (output += chunk))
  child.stderr.on('data', (chunk) => (error += chunk))
  await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) })
  assert.deepEqual(
    lines(output).map((item) => item.event),
    ['session.created'],
  )
  const second = call(['step', 'session', 'summit', '--at', '5.5s', ...pin(first.revision)]).value
  assert.deepEqual(await done, [0, null], error)
  assert.equal(error, '')
  assert.deepEqual(
    lines(output).map((e) => [e.event, e.sequence]),
    [
      ['session.created', first.latest],
      ['session.stepped', second.latest],
    ],
  )
  const cold = call([...watch, '--after', String(first.latest), '--filter', 'output.cold']).value
  assert.equal(cold.events.length, 1)
  assert.equal(cold.events[0].data.value, 3.2)
  assert.equal(cold.cursor, second.latest)
})
test('SIGINT and a bounded idle timeout unsubscribe and keep NDJSON output parseable', async (t) => {
  const { call, create, flags } = await project(t)
  call(create)
  const child = spawn(
    process.execPath,
    [...entry, ...watch, ...flags, ...wire, '--follow', '--filter', 'session.*'],
    { cwd: root, timeout: 8000 },
  )
  t.after(() => {
    if (child.exitCode === null) child.kill('SIGKILL')
  })
  const done = once(child, 'close')
  let output = '',
    error = ''
  child.stdout.on('data', (chunk) => (output += chunk))
  child.stderr.on('data', (chunk) => (error += chunk))
  await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) })
  child.kill('SIGINT')
  assert.deepEqual(await done, [1, null])
  assert.equal(lines(output).length, 1)
  assert.equal(JSON.parse(error).error.code, 'task.cancelled')
  const cursor = lines(output)[0].sequence
  const timed = call(
    [...watch, '--follow', '--after', String(cursor), '--timeout', '120', '--filter', 'output.*'],
    1,
  )
  assert.equal(timed.error.code, 'task.timeout')
  assert.equal(timed.observed.cursor, cursor)
  assert.deepEqual(timed.observed.events, [])
})
test('a deadline preserves the requested cursor during the first read and advances it after filtering', async (t) => {
  const { dir, flags, call, create } = await project(t)
  const { latest } = call(create).value
  assert.ok(latest > 1)
  const host = localEnvironment(dir)
  // Move the real task deadline at two specific I/O boundaries. Whether
  // parsing this session takes 1 ms or 500 ms must not select the case.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [phase, after] of [
    ['reading', 0],
    ['reading', 2],
    ['idle', 0],
    ['idle', 2],
  ] as const) {
    const { command } = parseArgv(
      [
        ...watch,
        ...flags,
        '--follow',
        '--filter',
        'output.*',
        ...(after ? ['--after', String(after)] : []),
      ],
      registry,
      'deadline',
    )
    const calls: string[] = []
    const result = await execute(
      command,
      {
        ...host,
        timeoutMs: 120,
        async read(file) {
          calls.push('read')
          const bytes = await host.read(file)
          if (phase === 'reading') t.mock.timers.tick(120)
          return bytes
        },
        subscribeFile() {
          return {
            async next() {
              calls.push('wait')
              t.mock.timers.tick(120)
            },
            close() {
              calls.push('close')
            },
          }
        },
      },
      registry,
    )
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'task.timeout')
    const idle = phase === 'idle'
    assert.deepEqual(calls, idle ? ['read', 'wait', 'close'] : ['read', 'close'])
    assert.deepEqual(result.observed, {
      session: 'summit',
      cursor: idle ? latest : after,
      latest: idle ? latest : 0,
      earliest: idle ? 1 : 0,
      events: [],
    })
  }
})
test('the service awaits each observer, releases once on cancellation or failure, and never acknowledges a failed write', async (t) => {
  const { dir, call, create, flags } = await project(t)
  call(create)
  const { command } = parseArgv([...watch, ...flags, '--follow'], registry, 'slow')
  let opened = 0,
    closed = 0,
    active = 0
  const env = {
    ...localEnvironment(dir),
    subscribeFile() {
      opened++
      return {
        next: () => new Promise<void>(() => {}),
        close() {
          closed++
        },
      }
    },
  }
  const controller = new AbortController()
  const received: number[] = []
  const result = await execute(
    command,
    {
      ...env,
      signal: controller.signal,
      async onEvent(event) {
        assert.equal(++active, 1)
        await wait(10)
        received.push(event.sequence)
        active--
        if (received.length === 3) controller.abort()
      },
    },
    registry,
  )
  assert.equal(result.ok, false)
  assert.deepEqual(received, [1, 2, 3])
  assert.equal(opened, 1)
  assert.equal(closed, 1)
  const failed = await execute(
    command,
    {
      ...env,
      onEvent(event) {
        if (event.sequence === 2) throw new Error('pipe closed')
      },
    },
    registry,
  )
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'watch.consumer')
  assert.equal((failed.observed as { cursor: number }).cursor, 1)
  assert.equal(opened, 2)
  assert.equal(closed, 2)
  const early = await execute(command, { ...env, signal: AbortSignal.abort() }, registry)
  assert.ok(!early.ok)
  assert.equal(early.error.kind, 'cancelled')
  assert.equal(opened, 2)
})
test('a real rapid game bounds history, signals cursor loss and rejects malformed ordering', async (t) => {
  const { call, path, content } = await project(t)
  const game = {
    version: 1,
    entities: [
      {
        kind: 'entity',
        id: 'Bell',
        components: [],
        rules: [
          {
            kind: 'when',
            trigger: { kind: 'every', period: 0.01 },
            effects: [{ kind: 'emit', name: 'ring', value: 1 }],
          },
        ],
      },
    ],
    systems: [],
  }
  const created = call(
    ['create', 'session', 'summit', '--stdin', '--at', '8s'],
    0,
    JSON.stringify(game),
  ).value
  assert.ok(created.latest > 512)
  assert.equal(call([...watch, '--after', '0'], 1).error.code, 'cursor.expired')
  const retained = call(watch).value
  assert.equal(retained.events.length, 512)
  assert.equal(retained.events[0].sequence, created.latest - 511)
  assert.equal(retained.cursor, created.latest)
  assert.deepEqual(
    call([...watch, '--after', String(created.latest - 512)]).value.events,
    retained.events,
  )
  const doc = JSON.parse(await content())
  doc.history[0].sequence++
  await writeFile(path, JSON.stringify(doc))
  assert.equal(call(watch, 1).error.code, 'session.history')
})
