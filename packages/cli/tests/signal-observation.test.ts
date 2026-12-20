import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { compilePlayhead } from '../../../src/engine/animation/index.js'
import {
  compileGame,
  derive,
  entity,
  frequency,
  game,
  gameTime,
  ref,
} from '../../../src/engine/composition/index.js'
import {
  animate,
  atTick,
  cadence,
  expose,
  observeSignal,
  signal,
} from '../../../src/engine/signals/index.js'
import { normalized, quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { localEnvironment } from '../src/node.js'
import { cli, root, processRun } from './process.js'
import { project } from './sessions.js'

const examples = 'packages/cli/examples/'
const load = (file: string) => parse(readFileSync(join(root, examples, file), 'utf8'))
const clock = compilePlayhead(load('arrival.playhead.yaml'))
const height = animate(load('lift.track.yaml'), clock.time)
const input = ['signal', '-f', examples + 'arrival.playhead.yaml', '--signal', '-', '--read-only']
const json = (v: unknown) => JSON.stringify(v)

test('signal plans list public reads and origins without a receiver, and values match an independent engine run', async () => {
  const plan = compileGame(game(clock.entity))
  const result = observeSignal(plan, height)
  assert.ok(result.ok)
  const { evaluate, ...info } = result.value
  assert.deepEqual(cli(['describe', ...input], 0, stringify(height)).value, info)
  assert.deepEqual(cli(['describe', ...input, '--emit', 'range'], 0, json(height)).value, info.output)
  assert.deepEqual(info.reads, ['Lift.elapsed'])
  assert.deepEqual(info.origin.unit, ['steps', 0, 'track', 'unit'])
  const run = plan.create()
  try {
    for (const tick of [250000, 500000, 1000000]) {
      run.advanceToTick(tick)
      const before = run.snapshot()
      const expected = evaluate(run)
      assert.ok(expected.ok)
      const argv = ['query', ...input, '--tick', String(tick), '--request-id', 'height']
      const actual = cli(argv, 0, json(height))
      assert.deepEqual(actual.value, { ...info, time: run.time, tick, value: expected.value })
      assert.deepEqual(run.snapshot(), before)
      if (tick === 1000000) {
        const registry = createRegistry()
        const response = await execute(
          parseArgv(argv, registry, 'height', root).command,
          localEnvironment(root, { stdin: async () => json(height) }),
          registry,
        )
        assert.deepEqual(response, actual)
        assert.equal(actual.value.value, 2)
      }
    }
  } finally {
    run.dispose()
  }
  const measured = processRun(
    ['query', ...input, '--at', '1s', '--emit', 'quantity', '--pass-through'],
    json(height),
  )
  assert.equal(measured.status, 0, measured.stderr + measured.stdout)
  assert.deepEqual(JSON.parse(measured.stdout), quantity('m', 2))
  const raw = processRun(
    ['query', ...input, '--at', '500ms', '--emit', 'value', '--pass-through'],
    json(height),
  )
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.equal(raw.stdout.trim(), '0.625')
})

test('the same signal reads from a saved session and from a restored snapshot without rewriting either', async (t) => {
  const { call, dir, content, session } = await project(t)
  const created = call(
    ['create', 'session', 'summit', '--stdin', '--tick', '1000000'],
    0,
    json(clock.ir),
  ).value
  const before = await content()
  const args = ['signal', ...session, '--signal', '-', '--read-only']
  const info = call(['describe', ...args], 0, json(height)).value
  assert.equal(info.session.revision, created.revision)
  assert.deepEqual(call(['query', ...args], 0, json(height)).value, {
    ...info,
    time: 1,
    tick: 1000000,
    value: 2,
  })
  assert.equal(call(['query', ...args, '--at', '1s'], 1, json(height)).error.code, 'context.session')
  assert.equal(call(['describe', ...args, '-f', 'none'], 1, json(height)).error.code, 'context.session')
  assert.equal(await content(), before)
  const saved = JSON.parse(before).checkpoint
  const file = join(dir, 'resume.json')
  await writeFile(file, json(saved))
  const snapshot = ['query', 'signals', '--signal', '-', '-f', 'resume.json', '--emit', 'value']
  assert.equal(call(snapshot, 0, json(height)).value, 2)
  assert.equal(call([...snapshot, '--tick', '1500000'], 0, json(height)).value, 4)
  assert.equal(readFileSync(file, 'utf8'), json(saved))
})

test('reader compilation and evaluation failures point to the original signal subtrees', async (t) => {
  const { call, dir } = await project(t)
  const options = ['signal', '--stdin', '--signal', 'view.json']
  const sampled = atTick(cadence('frame', frequency(30)), height)
  const weight = signal(ref('View', 'mix'), normalized(), 'simulation')
  const mix = game(expose(entity('View', derive('mix', gameTime())), weight))
  for (const [argv, source, project, code, path] of [
    [['describe', ...options], sampled, clock.ir, 'signal.sampleRequiresState', ['steps', 1]],
    [['query', ...options, '--tick', '1000000'], height, mix, 'signal.reference', ['source', 'ref']],
    [['query', ...options, '--at', '1200ms'], weight, mix, 'signal.outOfRange', ['source']],
  ] as const) {
    const raw = JSON.stringify(source, null, 2)
    await writeFile(join(dir, 'view.json'), raw)
    const failed = call([...argv], 1, json(project))
    assert.equal(failed.error.code, code)
    assert.deepEqual(failed.error.path, path)
    const [where] = failed.locations
    assert.equal(where.file, 'view.json')
    assert.deepEqual(where.source, path)
    assert.deepEqual(
      JSON.parse(raw.slice(where.start.offset, where.end.offset)),
      path.reduce<unknown>((value, key) => (value as Record<string | number, unknown>)[key], source),
    )
  }
})

test('source conflicts and missing execution rights fail before consuming the operands', async () => {
  const registry = createRegistry()
  let reads = 0
  const run = (argv: string[]) =>
    execute(
      parseArgv(argv, registry, 'guard').command,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async () => {
          reads++
          return json(clock.ir)
        },
        stdin: async () => {
          reads++
          return json(height)
        },
      },
      registry,
    )
  for (const [argv, code] of [
    [['query', ...input], 'permission.denied'],
    [['describe', 'signal', '--stdin', '--signal', '-'], 'input.conflict'],
    [['describe', 'signal', '--signal', '-'], 'input.required'],
  ] as const) {
    const result = await run([...argv])
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
  }
  assert.equal(reads, 0)
  assert.ok((await run(['describe', ...input])).ok)
  assert.equal(reads, 2)
})
