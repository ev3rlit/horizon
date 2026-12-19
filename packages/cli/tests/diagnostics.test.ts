import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  after,
  component,
  derive,
  divide,
  emit,
  entity,
  event,
  fail,
  game,
  increment,
  parallel,
  parallelReport,
  payload,
  ref,
  reject,
  seconds,
  sequence,
  set,
  when,
  compileGame,
  issue,
} from '../../../src/engine/composition/index.js'
import { cli, processRun } from './process.js'
import { pin, project } from './sessions.js'

const source = game(
  entity(
    'Winch',
    component('turns', 0),
    component('rate', 4),
    derive('eta', divide(40, ref('rate'))),
    when(
      event('start'),
      sequence(
        increment('turns', 1),
        emit('check'),
        parallel(set('rate', payload()), emit('moving'), after(seconds(2), emit('arrived'))),
      ),
    ),
    when(
      event('test'),
      parallel(
        reject('power.offline'),
        emit('armed'),
        parallel(fail('lift.overload'), reject('door.blocked')),
      ),
    ),
  ),
)
const start = [{ at: 1, event: 'start', value: 0, entity: 'Winch' }]
test('a derived-value error exposes settled state and committed observations only', async (t) => {
  const { call, dir, create, content } = await project(t)
  await writeFile(join(dir, 'game.yaml'), JSON.stringify(source))
  await writeFile(join(dir, 'inputs.json'), JSON.stringify(start))
  const args = [
    'simulate',
    'game',
    '-f',
    'game.yaml',
    '--replay',
    'inputs.json',
    '--at',
    '1s',
    '--trace',
  ]
  const failed = call(args, 1)
  const run = compileGame(source).prepare({ inputs: start })
  try {
    const result = run.tryAdvanceTo(1)
    assert.ok(!result.ok)
    assert.deepEqual(failed.error, result.error)
    assert.equal(failed.error.code, 'math.divideByZero')
    assert.deepEqual(failed.observed.state, run.inspect())
    assert.equal(failed.observed.state.values['Winch.rate'], 4)
    assert.equal(failed.observed.state.values['Winch.eta'], 10)
    assert.equal(failed.observed.state.values['Winch.turns'], 1)
    assert.equal(failed.observed.state.waiting, 0)
    assert.deepEqual(
      failed.observed.outputs.map((o: { name: string }) => o.name),
      ['check'],
    )
  } finally {
    run.dispose()
  }
  const session = call(create.slice(0, -2)).value
  const before = await content()
  const step = ['step', 'session', 'summit', '--at', '1s', ...pin(session.revision)]
  for (const argv of [step, [...step, '--dry-run']]) {
    const stopped = call(argv, 1)
    assert.deepEqual(stopped.error, failed.error)
    assert.equal(stopped.observed.applied, false)
    assert.equal(await content(), before)
    const seen = call([
      'watch',
      'events',
      '--session',
      'summit',
      '--after',
      String(session.latest),
    ]).value
    assert.deepEqual(seen.events, [])
  }
})
test('nested parallel failures survive process transport, and diagnostics preserve peer branches separately from causes', async (t) => {
  const { call, dir, content, flags } = await project(t)
  await writeFile(join(dir, 'winch.json'), JSON.stringify(source))
  const { revision } = call(['create', 'session', 'summit', '-f', 'winch.json']).value
  const before = await content()
  const args = [
    'send',
    'event',
    'test',
    '--entity',
    'Winch',
    '--session',
    'summit',
    ...pin(revision),
    '--request-id',
    'failure-02',
  ]
  const failed = call(args, 1)
  assert.equal(failed.error.code, 'parallel.failed')
  const expected = parallelReport(failed.error)!
  assert.deepEqual(
    expected.branches.map((b) => b.status),
    ['failed', 'ready', 'failed'],
  )
  assert.equal(await content(), before)
  const explain = cli(['explain', 'error', '--stdin'], 0, JSON.stringify(failed)).value
  assert.equal(explain.requestId, 'failure-02')
  const [top, left, group, first, second] = explain.diagnostics
  assert.deepEqual(
    explain.diagnostics.map((d: { code: string }) => d.code),
    ['parallel.failed', 'power.offline', 'parallel.failed', 'lift.overload', 'door.blocked'],
  )
  assert.deepEqual(top.branches, ['failed', 'ready', 'failed'])
  assert.deepEqual(group.branches, ['failed', 'failed'])
  assert.equal(left.parent, 0)
  assert.equal(left.branch, 0)
  assert.equal(group.parent, 0)
  assert.equal(group.branch, 2)
  assert.equal(first.parent, 2)
  assert.equal(second.parent, 2)
  assert.deepEqual(second.path.slice(-4), ['effects', 2, 'effects', 1])
  const output = processRun([...args, ...flags])
  assert.equal(output.status, 1)
  assert.equal(output.stdout, '')
  assert.match(output.stderr, /power.offline/)
  assert.match(output.stderr, /lift.overload/)
  assert.match(output.stderr, /door.blocked/)
})
test('causal errors remain ordered, input envelopes must be failures and forwarded errors retain all original fields', () => {
  const problem = issue('compile.input', {
    phase: 'compile',
    path: ['signals', 3],
    cause: issue('syntax.invalid', { message: 'invalid' }),
    context: { expected: 3 },
  })
  const explanation = cli(['explain', 'error', '--stdin'], 0, JSON.stringify(problem)).value
  assert.deepEqual(explanation.diagnostics[0].context, { expected: 3 })
  assert.equal(explanation.diagnostics[1].parent, 0)
  assert.equal(explanation.diagnostics[1].origin, 'cause')
  assert.equal(explanation.diagnostics[1].code, 'syntax.invalid')
  const raw = processRun(
    ['validate', 'error', '--stdin', '--pass-through'],
    JSON.stringify({ ok: false, error: problem }),
  )
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), problem)
  assert.equal(
    cli(['explain', 'error', '--stdin'], 1, JSON.stringify({ ok: true, error: problem })).error.code,
    'schema.invalid',
  )
})
