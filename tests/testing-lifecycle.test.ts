import assert from 'node:assert/strict'
import test from 'node:test'
import {
  after,
  at,
  chance,
  component,
  cue,
  emit,
  entity,
  equals,
  event,
  fail,
  game,
  increment,
  P,
  ref,
  seconds,
  when,
  type Game,
  type Processor,
  type Simulation,
} from '../packages/engine/src/composition'
import {
  compileTests,
  compileTestsResult,
  expectAt,
  suite,
  testReportSchema,
  worldTest,
} from '../packages/engine/src/testing'

const units = ref('Press', 'units')
const port: Game = {
  version: 1,
  entities: [],
  systems: [],
  processors: [{ id: 'Printer', version: 1, parameters: null }],
}
const press = game(
  port,
  entity(
    'Press',
    component('units', 0),
    when(at(seconds(0)), increment('units', 1), emit('start'), after(seconds(2), emit('late'))),
    when(event('print'), increment('units', 1), emit('page'), chance(P(0.5), emit('coupon'))),
    when(event('fault'), fail('printer.jam')),
  ),
)
const print = (id: string, count = 2, command = 'print', through = 1) =>
  worldTest(
    id,
    press,
    { seed: 5, through, inputs: [cue(seconds(0.5), command)] },
    expectAt(seconds(through), equals(units, count)),
  )
const cases = suite(
  print('ok'),
  print('wrong', 3),
  print('error', 1, 'fault'),
  print('long', 2, 'print', 3),
)

function printer(failClose = false) {
  const jobs: { sim: Simulation; changes: number[]; events: string[]; closed: number }[] = []
  let subscriptions = 0
  const stub: Processor = {
    id: 'Printer',
    version: 1,
    link() {
      return {
        dependencies: {
          reads: ['Press.units', 'start', 'page', 'coupon', 'late'],
          writes: [],
          emits: [],
        },
        open(host) {
          const sim = host.simulation()
          const changes: number[] = [],
            events: string[] = []
          const job = { sim, changes, events, closed: 0 }
          jobs.push(job)
          const off = sim.subscribe(units, (value) => changes.push(value))
          subscriptions++
          return {
            api: {},
            save: () => null,
            output(_, name) {
              events.push(name)
            },
            dispose() {
              off()
              subscriptions--
              job.closed++
              if (failClose) throw Error('printer release failed')
            },
          }
        },
      }
    },
  }
  return { jobs, plan: compileTests(cases, { processors: [stub] }), subscriptions: () => subscriptions }
}

test('C3: every exit releases subscriptions, pending work, processor and simulation before reuse', () => {
  const missing = compileTestsResult(cases)
  assert.equal(missing.ok, false)
  if (!missing.ok) assert.equal(missing.error.code, 'processor.missing')
  const { jobs, plan, subscriptions } = printer()
  assert.equal(jobs.length, 0)
  for (const [id, expected, code] of [
    ['ok', 'passed', undefined],
    ['wrong', 'failed', 'test.mismatch'],
    ['error', 'failed', 'test.unhandled'],
    ['cancel', 'cancelled', 'test.cancelled'],
  ] as const) {
    const controller = new AbortController()
    const row = plan.run({
      id: id === 'cancel' ? 'ok' : id,
      signal: controller.signal,
      onFrame: () => {
        if (id === 'cancel') controller.abort()
      },
    }).cases[0]
    assert.equal(row.status, expected)
    assert.equal(row.failures[0]?.code, code)
    assert.equal(subscriptions(), 0)
    const job = jobs.at(-1)!
    assert.equal(job.closed, 1)
    assert.equal(job.changes[0], 1)
    assert.equal(job.events[0], 'start')
    assert.equal(job.events.includes('late'), false)
    const stale = job.sim.tryAdvanceToTick(3000000)
    if (stale.ok) assert.fail()
    assert.equal(stale.error.code, 'runtime.disposed')
    assert.equal(job.sim.trySnapshot().ok, false)
    const events = job.events.slice()
    const repeat = plan.run('long').cases[0]
    assert.equal(repeat.status, 'passed')
    assert.equal(repeat.events.filter((e) => e.kind === 'output' && e.output.name === 'late').length, 1)
    assert.deepEqual(job.events, events)
    assert.equal(subscriptions(), 0)
  }
  assert.equal(jobs.length, 8)
  assert.ok(jobs.every((j) => j.closed === 1))
})

test('C3: a failed release is reported without erasing cancellation or a prior mismatch', () => {
  const { jobs, plan, subscriptions } = printer(true)
  const controller = new AbortController()
  const cancelled = plan.run({ id: 'ok', signal: controller.signal, onFrame: () => controller.abort() })
  assert.equal(cancelled.cases[0].status, 'cancelled')
  assert.deepEqual(cancelled.cases[0].failures.map((f) => f.code).sort(), [
    'test.cancelled',
    'test.cleanup',
  ])
  assert.equal(testReportSchema.safeParse(cancelled).success, true)
  const mismatch = plan.run('wrong').cases[0]
  assert.deepEqual(
    mismatch.failures.map((f) => f.code),
    ['test.mismatch', 'test.cleanup'],
  )
  assert.equal(mismatch.failures[1].error?.code, 'processor.dispose')
  assert.equal(subscriptions(), 0)
  assert.ok(jobs.every((j) => j.closed === 1))
})

test('C3: observing a replay preserves the exact state, random stream and output order', () => {
  const { jobs, plan } = printer()
  const control = plan.replay('long').create()
  try {
    control.advanceToTick(3000000)
    const expected = control.snapshot()
    assert.ok(expected.streams.length)
    const report = plan.run({
      id: 'long',
      onFrame: (_, frame) => {
        assert.ok(Object.isFrozen(frame.values))
        if (frame.tick === 3000000) assert.deepEqual(jobs.at(-1)!.sim.snapshot(), expected)
      },
    })
    const observed = report.cases[0]
    assert.equal(observed.status, 'passed')
    assert.equal(observed.trace.at(-1)?.tick, 3000000)
    assert.deepEqual(jobs[1].events, jobs[0].events)
    assert.deepEqual(jobs[1].changes, [1, 2])
    assert.deepEqual(
      observed.events.flatMap((event) => (event.kind === 'output' ? [event.output.name] : [])),
      jobs[0].events,
    )
    assert.deepEqual(plan.run('long'), report)
  } finally {
    control.dispose()
  }
})

test('C3: abort before opening a run keeps row identity and seed and allocates no owner', () => {
  const { jobs, plan } = printer()
  const report = plan.run({ signal: AbortSignal.abort() })
  assert.deepEqual(
    report.cases.map((row) => [row.id, row.seed, row.status]),
    ['ok', 'wrong', 'error', 'long'].map((id) => [id, 5, 'cancelled']),
  )
  assert.equal(jobs.length, 0)
})
