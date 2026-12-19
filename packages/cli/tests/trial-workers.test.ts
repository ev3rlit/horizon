import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import type { Worker } from 'node:worker_threads'
import { parse } from 'yaml'
import { compileGame, ref, seconds } from '../../../src/engine/composition/index.js'
import { compileTrials, seeds, trial, trials } from '../../../src/engine/trials/index.js'
import { nodeWorkers } from '../../../src/engine/trials/node.js'
import { retry, task, timeout } from '../../../src/engine/tasks.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { localEnvironment } from '../src/node.js'
import { project } from './sessions.js'
import { cli, processRun, root } from './process.js'

const load = (part: string) => parse(readFileSync(root + 'packages/cli/examples/ferry.' + part, 'utf8'))
const game = compileGame(load('game.yaml')).ir
const inputs = load('replay.json')
const stock = ref('Counter', 'stock')
const record = { inputs, through: 1, step: 0.5 }
const data = trials(game, stock, seeds('crossing', record, 7, 3, 11, 2, 8))
const spec = JSON.stringify(data)
const registry = createRegistry()
const words = ['run', 'trials', '--stdin']
function command(args: string[]) {
  return parseArgv([...words, ...args], registry, 'passage').command
}
function host() {
  return localEnvironment('.', { stdin: async () => spec })
}
function workers(t: import('node:test').TestContext) {
  const all: Worker[] = []
  const live = new Set<Worker>()
  let opening: ((w: Worker) => void) | undefined
  function next() {
    return new Promise<Worker>((resolve) => {
      opening = resolve
    })
  }
  function observe(worker: Worker) {
    if (!worker.threadName?.startsWith('trials-')) return
    opening?.(worker)
    opening = undefined
    all.push(worker)
    live.add(worker)
    worker.once('exit', () => live.delete(worker))
  }
  process.on('worker', observe)
  t.after(async () => {
    process.off('worker', observe)
    await Promise.all([...live].map((w) => w.terminate()))
  })
  return { all, live, next }
}

test('nodeWorkers run actual CLI trials and the same request in the SDK without changing row order or results', async (t) => {
  const { all, live } = workers(t)
  const expected = await execute(command([]), host(), registry)
  assert.equal(expected.ok, true)
  assert.equal(all.length, 0)
  const direct = compileTrials(data).run()
  assert.ok(direct.ok)
  assert.deepEqual(expected.value, direct.value)
  for (const size of [1, 2, 3]) {
    const before: number = all.length
    const args = ['--workers', String(size)]
    const value = await execute(command(args), host(), registry)
    assert.deepEqual(value, expected)
    assert.equal(all.length - before, size)
    assert.equal(live.size, 0)
    assert.ok(all.every((w) => w.threadId === -1))
  }
  const wire = processRun([...words, '--json', '--request-id', 'passage'], spec)
  const parallel = processRun([...words, '--json', '--request-id', 'passage', '--workers', '3'], spec)
  for (const result of [wire, parallel]) {
    assert.equal(result.status, 0, result.stderr || result.stdout)
    assert.equal(result.stderr, '')
  }
  assert.equal(wire.stdout, parallel.stdout)
})

test(
  'cancellation, deadline, worker loss and task-controlled retry release the real workers without partial publication',
  { timeout: 30000 },
  async (t) => {
    const { all, live, next: nextWorker } = workers(t)
    const ctl = new AbortController()
    const next = nextWorker()
    const starting = execute(command(['--workers', '2']), { ...host(), signal: ctl.signal }, registry)
    const running = await next
    await once(running, 'online')
    ctl.abort()
    const cancelled = await starting
    assert.ok(!cancelled.ok)
    assert.equal(cancelled.error.code, 'task.cancelled')
    assert.equal(cancelled.observed, undefined)
    assert.equal(live.size, 0)
    const timed = await execute(command(['--workers', '2']), { ...host(), timeoutMs: 1 }, registry)
    assert.ok(!timed.ok)
    assert.equal(timed.error.code, 'task.timeout')
    assert.equal(live.size, 0)
    const arg = ['--workers', '2']
    const lost = nextWorker()
    const first = execute(command(arg), host(), registry)
    await (await lost).terminate()
    const broken = await first
    assert.ok(!broken.ok)
    assert.equal(broken.error.code, 'trial.worker')
    assert.equal(broken.observed, undefined)
    assert.equal(live.size, 0)
    const count = all.length
    const recovery = nextWorker()
    const policy = task('passage', timeout(seconds(10)), retry(2, 'trial.worker'))
    const repeated = execute(
      command([...arg, '--task', 'again.json']),
      {
        ...host(),
        read: async (file) => {
          assert.equal(file, 'again.json')
          return JSON.stringify(policy)
        },
      },
      registry,
    )
    await (await recovery).terminate()
    assert.deepEqual(await repeated, await execute(command([]), host(), registry))
    assert.equal(all.length - count, 4)
    assert.equal(live.size, 0)
  },
)

test('dispatch remains opt-in for SDK hosts and the task has one bounded input before any worker starts', async (t) => {
  const { all } = workers(t)
  const noPool = { ...host(), trialPool: undefined }
  const absent = await execute(command(['--workers', '2']), noPool, registry)
  assert.ok(!absent.ok)
  assert.equal(absent.error.code, 'trial.unavailable')
  const conflict = await execute(command(['--workers', '2', '--task', '-']), host(), registry)
  assert.ok(!conflict.ok)
  assert.equal(conflict.error.code, 'input.conflict')
  const bad = await execute(
    command(['--workers', '2', '--task', 'config.json']),
    {
      ...host(),
      read: async () =>
        '{"kind":"task","id":"try","version":1,"policies":[{"kind":"timeout","duration":0}]}',
    },
    registry,
  )
  assert.ok(!bad.ok)
  assert.equal(bad.locations?.[0]?.file, 'config.json')
  assert.deepEqual(bad.error.path, ['policies', 0, 'duration'])
  assert.equal(cli([...words, '--task', 'missing.json'], 1, spec).error.code, 'input.conflict')
  assert.equal(cli([...words, '--workers', '17'], 1, spec).error.code, 'schema.invalid')
  assert.equal(all.length, 0)
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'trips.json'), spec)
  const policy = task('bound', timeout(seconds(4)))
  const args = ['run', 'trials', '-f', 'trips.json', '--workers', '2', '--task', '-']
  // A millisecond stdin timeout could fail before the task is started.
  await writeFile(join(dir, 'worker-policy.json'), JSON.stringify(policy))
  assert.equal(
    call([...args.slice(0, -1), 'worker-policy.json', '--timeout', '1'], 1).error.code,
    'task.timeout',
  )
  assert.deepEqual(
    call(args, 0, JSON.stringify(policy)).value,
    call(['run', 'trials', '-f', 'trips.json']).value,
  )
})

test('a dense row in a later partition keeps its global index and all other successful rows', async (t) => {
  const { live } = workers(t)
  const dense = trials(
    data,
    trial('full', { through: 0.1, step: 0.000001 }),
    trial('after', { through: 0 }),
  )
  const submit = { ...host(), stdin: async () => JSON.stringify(dense), trialPool: nodeWorkers }
  const actual = await execute(command(['--workers', '3']), submit, registry)
  assert.ok(!actual.ok)
  assert.deepEqual(actual, await execute(command([]), submit, registry))
  assert.equal(actual.error.code, 'trial.captureLimit')
  assert.deepEqual(actual.error.path, ['runs', 5])
  assert.equal(live.size, 0)
})

// Preload only in the process under test. Trigger Ctrl-C once a real worker
// is online, independently of machine speed or TypeScript loading time.
test('SIGINT while a trial worker is online exits with a single cancellation response', () => {
  const preload =
    "process.on('worker', w=>{if(w.threadName==='trials-0') w.once('online',()=>process.kill(process.pid,'SIGINT'))})"
  const command = [
    '--import',
    'tsx',
    '--import',
    'data:text/javascript,' + encodeURIComponent(preload),
    'packages/cli/src/main.ts',
  ]
  const result = processRun(
    [...words, '--workers', '2', '--json', '--request-id', 'interrupt'],
    spec,
    command,
  )
  assert.equal(result.status, 1, result.stderr || result.stdout)
  assert.equal(result.stderr, '')
  assert.equal(result.stdout.trimEnd().split('\n').length, 1)
  const answer = JSON.parse(result.stdout)
  assert.equal(answer.requestId, 'interrupt')
  assert.equal(answer.error.code, 'task.cancelled')
  assert.equal(answer.observed, undefined)
})
