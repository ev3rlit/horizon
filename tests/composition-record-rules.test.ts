import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { compileGame, records, rows as r } from '../packages/engine/src/composition/index.js'

const book = records(
  'Depot',
  1,
  z.strictObject({
    jobs: z.array(z.strictObject({ id: z.int(), cost: z.int() })),
    total: z.int(),
    running: z.boolean(),
  }),
)
const machine = r.rules(book, {
  double: r.port('query', { reads: ['Meter'] }, 1, () => (x: number) => 2 * x),
  debit: r.port('command', { writes: ['Budget'] }, 1, () => (x: number) => x),
})
const state = {
  jobs: [
    { id: 1, cost: 3 },
    { id: 2, cost: 5 },
  ],
  total: 0,
  running: false,
}
const { read, op } = r
const program: r.Program = {
  data: {},
  views: {
    due: r.select('filter', read('state.jobs'), 'item', op('lte', read('item.cost'), read('input'))),
  },
  commands: { start: [r.set('running', true)] },
  clock: {
    interval: 10,
    active: read('state.running'),
    before: [
      r.stage(
        'consume',
        r.each(
          r.view('due', 5),
          'job',
          r.set('total', op('add', read('state.total'), op('double', read('job.cost')))),
          r.remove('jobs', read('job')),
          r.emit('done', read('job.id')),
        ),
      ),
    ],
    after: [r.emit('clock', read('tick'))],
  },
}
function plan(p: r.Program) {
  return compileGame(JSON.parse(JSON.stringify(machine.declare(state, p))), { processors: [machine] })
}
test('a nested rule plan owns its schedule, snapshot membership and ordered output', () => {
  const p = plan(program)
  assert.ok(p.processors[0].reads.includes('Meter'))
  assert.deepEqual(p.processors[0].emits, ['done', 'clock'])
  const a = p.create(),
    m = a.processor(machine)
  assert.equal((m.read('due', 3) as unknown[]).length, 1)
  m.step()
  assert.equal(a.tick, 0)
  m.command('start')
  a.advanceToTick(20)
  assert.deepEqual(m.events, [1, 2, 10, 20])
  assert.equal(m.state.total, 16)
  const b = p.restore(JSON.parse(JSON.stringify(a.snapshot())))
  b.processor(machine).step()
  assert.deepEqual(b.processor(machine).events, [30])
  assert.equal(a.tick, 20)
  a.dispose()
  b.dispose()
  assert.throws(() => m.step())
})
test('composition preserves the original, rejects impure views, bad links and out-of-scope rows', () => {
  const other = plan({ ...program, clock: { ...program.clock!, before: [r.set('total', 42)] } }).create()
  const m = other.processor(machine)
  m.command('start')
  m.step()
  assert.equal(m.state.total, 42)
  assert.equal(m.state.jobs.length, 2)
  other.dispose()
  for (const invalid of [
    op('debit', 1),
    op('double'),
    op('absent'),
    op('add', 1, 'bad'),
    read('job.id'),
    read('state.missing'),
    r.view('bad'),
  ])
    assert.throws(() => plan({ ...program, views: { ...program.views, bad: invalid } }))
  assert.throws(() => plan({ ...program, commands: { x: [r.remove('total', 1)] } }))
  assert.throws(() => plan({ ...program, commands: { x: [r.invoke('double', 1)] } }))
})

test('stage edits are scoped and failures retain their nested declaration path', () => {
  const original = program.clock!.before
  assert.throws(() => r.replaceStage(original, 'lost'))
  assert.throws(() => r.replaceStage([...original, ...original], 'consume'))
  const nested = r.replaceStage(original, 'consume', r.stage('bad', r.remove('jobs', 42)))
  const p = plan({ ...program, commands: { dispatch: nested } })
  const run = p.create()
  assert.throws(() => run.processor(machine).command('dispatch'), {
    path: ['consume', 'bad'],
  })
  assert.deepEqual(run.processor(machine).state, state)
  run.dispose()
})
test('observers cannot execute another command or snapshot half a rule', () => {
  const p = plan({ ...program, commands: { start: [r.emit('notice', 1), r.set('running', true)] } })
  let checked = false
  const run = p.create({
    onNotice() {
      assert.throws(() => run.processor(machine).command('start'))
      assert.throws(() => run.snapshot())
      checked = true
    },
  })
  assert.ok(run.processor(machine).command('start'))
  assert.ok(checked)
  assert.equal(run.processor(machine).state.running, true)
  run.dispose()
})
