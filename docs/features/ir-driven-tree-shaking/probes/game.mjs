import assert from 'node:assert/strict'
import { z } from 'zod'
import * as composition from 'everlight-engine/composition'
import * as live from 'everlight-engine/live'

// A host routes the two emissions. One response is scheduled after the checkpoint.
const request = composition.entity(
  'Origin',
  composition.component('seen', 0),
  composition.component('balance', 4),
  composition.when(composition.event('start'), composition.emit('ask', 3)),
  composition.when(composition.event('reply'), composition.set('seen', composition.payload())),
)
const padding = Array.from({ length: 48 }, (_, i) =>
  composition.when(composition.event('mute' + i), composition.emit('idle')),
)
const responder = composition.entity(
  'Responder',
  ...padding,
  composition.rule(
    'last',
    composition.when(
      composition.event('ask'),
      composition.after(
        composition.microseconds(1000),
        composition.emit(
          'reply',
          composition.add(composition.payload(), composition.ref('Origin', 'balance')),
        ),
      ),
    ),
  ),
)
const plan = composition.compileGame(composition.game(request, responder))
const seen = composition.ref('Origin', 'seen')
const log = []
const a = plan.create({ onEmit: (o) => log.push([o.name, o.value]) }),
  b = plan.create()
const first = plan.explain().value
const last = plan.explain({ offset: 50 }).value
console.log(
  'pages',
  first.page,
  first.units.length,
  last.units.map((x) => x.id),
)
assert.equal(first.page.total, 54)
assert.equal(plan.graph.rules.length, 51)
assert(!first.units.some((x) => x.id === 'Responder#last'))
assert.equal(last.units[0].id, 'Responder#last')
const [ask] = a.send('start')
assert.equal(a.snapshot().flow.waits.length, 0)
assert.equal(a.read(seen), 0)
a.send(ask.name, ask.value)
assert.equal(a.snapshot().flow.waits.length, 1)
const replay = []
const resumed = plan.restore(JSON.parse(JSON.stringify(a.snapshot())), {
  onEmit: (o) => replay.push([o.name, o.value]),
})
a.advanceToTick(1000)
assert.deepEqual(log, [
  ['ask', 3],
  ['reply', 7],
])
assert.equal(a.read(seen), 0)
const stop = a.subscribe(seen, (x) => log.push(['seen', x]))
a.send(...log[1])
stop()
assert.deepEqual(log.slice(2), [['seen', 7]])
resumed.advanceToTick(1000)
assert.deepEqual(replay, [['reply', 7]])
resumed.send(...replay[0])
assert.equal(a.read(seen), 7)
assert.deepEqual(resumed.snapshot(), a.snapshot())
assert.equal(b.read(seen), 0)
console.log('explicit routing, restored, other', log, resumed.read(seen), b.read(seen))
a.dispose()
b.dispose()
resumed.dispose()

// Late observation, ordinary binding and a rule that initially has no matching row.
const count = { bind: 0, eval: 0 }
const extra = composition.primitive({
  id: 'probe.extra',
  version: 1,
  parameters: ['x'],
  options: z.null(),
  bind: () => {
    count.bind++
    return (x) => {
      count.eval++
      return 2 * x
    }
  },
})
const algebra = composition.algebra(extra)
const observe = composition.compileGame(composition.game(request), { algebra })
assert.equal(observe.graph.operations.length, 0)
const formula = observe.formula('Origin', extra(null, composition.ref('seen'))).value
console.log('observation', observe.graph.operations, formula.operations, { ...count })
assert.deepEqual(formula.reads, ['Origin.seen'])
const reader = observe.create()
reader.send('reply', 4)
assert.equal(formula.evaluate(reader).value, 8)
reader.dispose()
const program = composition.game(
  composition.entity(
    'Meter',
    composition.when(
      composition.event('go'),
      composition.emit('sample', extra(null, composition.payload())),
    ),
  ),
)
count.bind = count.eval = 0
const linked = composition.compileGame(program, { algebra })
console.log(
  'game link',
  linked.graph.operations,
  { ...count },
  linked.explain().value.summary.unknownAccess,
)
assert.deepEqual(count, { bind: 1, eval: 0 })
const meter = linked.create()
assert.equal(meter.send('go', 4)[0].value, 8)
assert.deepEqual(count, { bind: 1, eval: 1 })
console.log('game send', count)
meter.dispose()

// An unused but permitted function becomes reachable in a later revision.
const model = composition.game(
  composition.functions({
    normal: composition.lambda(['n'], ({ n }) => composition.multiply(2, n)),
    reserve: composition.lambda(['n'], ({ n }) => composition.divide(n, 2)),
  }),
  composition.entity(
    'Meter',
    composition.when(
      composition.event('go'),
      composition.emit('price', composition.invoke('normal', composition.payload())),
    ),
  ),
)
const session = live.bindLiveGame('counter', composition.compileGame(model).create(), {
  events: { go: { min: 0, max: 100 } },
  states: {},
  functions: ['normal', 'reserve'],
  observe: () => ({}),
})
const value = () =>
  session.execute({ operation: { kind: 'event', id: 'go', value: 8 } }).effects[0].value
const before = value()
const patch = (name, body) => ({
  baseRevision: 0,
  patch: [{ op: 'replace', path: '/functions/' + name + '/body', value: body }],
})
assert.throws(() => session.apply(patch('newFn', 2)), /live.unsupported/)
assert.throws(() =>
  session.apply({ baseRevision: 0, patch: [{ op: 'add', path: '/functions/newFn/body', value: 2 }] }),
)
const called = composition.lambda(['n'], ({ n }) => composition.invoke('reserve', n))
session.apply(patch('normal', called.body))
const after = value()
session.apply({ baseRevision: 1, history: 'undo' })
assert.deepEqual([before, after, value()], [16, 4, 16])
console.log('later invocation', before, after, value())
session.close()

const future = composition.game(
  composition.entity('Seed'),
  composition.dynamic(
    composition.system(
      'Future',
      composition.matching('weight'),
      composition.when(
        composition.event('run'),
        composition.emit('output', extra(null, composition.ref('weight'))),
      ),
    ),
  ),
)
for (const config of [{ algebra }, {}]) {
  const cold = composition.compileGame(future, config)
  assert.deepEqual([cold.graph.rules.length, cold.graph.operations.length], [0, 0])
  const instance = cold.create()
  const edit = instance.edit(
    composition.spawn(composition.entity('Box', composition.component('weight', 4))),
  )
  const result = edit.ok ? instance.send('run').map((o) => o.value) : edit.error.code
  console.log('dynamic', cold.graph.rules.length, cold.graph.operations.length, result)
  assert.deepEqual(result, config.algebra ? [8] : 'operation.missing')
  if (config.algebra) {
    assert.ok(edit.ok)
    assert.equal(instance.graph.operations.length, 1)
  } else {
    assert.equal(edit.error.code, 'operation.missing')
    assert.equal(instance.graph.operations.length, 0)
  }
  instance.dispose()
}

// Two implementations with the same declared identity, used only as a negative control.
const compiler = composition.createGameCompiler()
const replacement = composition.primitive({
  id: 'probe.extra',
  version: 1,
  parameters: ['x'],
  options: z.null(),
  bind: () => (x) => x * 3,
})
const other = composition.algebra(replacement)
for (const provider of [algebra, algebra, other, algebra]) {
  const { plan, report } = compiler.compile(program, { algebra: provider })
  const run = plan.create(),
    n = run.send('go', 4)[0].value
  console.log('provider', report.compiled[0]?.reason ?? 'reused', n)
  assert.equal(n, provider === other ? 12 : 8)
  run.dispose()
}
