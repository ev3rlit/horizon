import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  above,
  add,
  algebra,
  atomic,
  boost,
  chance,
  compilationReportSchema,
  compileGame,
  compileGameResult,
  component,
  createGameCompiler,
  cue,
  derive,
  divide,
  emit,
  entity,
  event,
  frequency,
  game,
  increment,
  matching,
  P,
  payload,
  primitive,
  ref,
  rule,
  seconds,
  sequence,
  set,
  squareRoot,
  system,
  when,
  type Entity,
  type Game,
  type GamePlan,
  type GameCompilation,
} from '../packages/engine/src/composition'

function mill(gain = 1, base = 0) {
  return game(
    entity(
      'Mill',
      component('power', base),
      component('total', 0),
      derive('efficiency', add(ref('power'), ref('total'))),
      rule('turn', when(event('turn'), sequence(increment('power', gain), emit('power', ref('power'))))),
      rule('load', when(event('load'), set('total', divide(add(2, 4), payload())))),
      rule('sample', when(frequency(2), chance(P(0.5), emit('sample', squareRoot(ref('power')))))),
    ),
  )
}
function verify(source: Game, { plan, report }: GameCompilation) {
  const full = compileGame(source)
  assert.deepEqual(compilationReportSchema.parse(JSON.parse(JSON.stringify(report))), report)
  assert.deepEqual(plan.graph, full.graph)
  assert.deepEqual(plan.explain(), full.explain())
  assert.deepEqual(plan.failurePaths(), full.failurePaths())
  function observe(p: GamePlan) {
    const options = {
      seed: 17,
      through: 2,
      step: 0.25,
      inputs: [
        cue(seconds(0.25), 'turn'),
        cue(seconds(0.5), 'load', 3),
        cue(seconds(1), 'load', 0),
        cue(seconds(1), 'turn'),
        cue(seconds(1.5), 'load', 2),
      ],
    }
    const result = p.replay(options)
    if (!result.ok) assert.fail(JSON.stringify(result.error))
    const sim = p.create(options)
    const failure = sim.tryAdvanceTo(1)
    assert.equal(failure.ok, false)
    const saved = sim.snapshot()
    const branch = p.restore(saved)
    branch.advanceTo(2)
    return { frames: [...result.value], failure, saved, restored: branch.snapshot() }
  }
  assert.deepEqual(observe(plan), observe(full))
}

test('One rule edit retains linked actions, graph metadata and fold counts. Shared contracts invalidate every affected row', () => {
  const compiler = createGameCompiler()
  const start = compiler.compile(mill())
  assert.deepEqual(start.report.counts, { reused: 0, compiled: 3, removed: 0 })
  const changed = compiler.compile(mill(2))
  assert.deepEqual(changed.report.reused, ['Mill#load', 'Mill#sample'])
  assert.equal(changed.plan.graph.rules[1], start.plan.graph.rules[1])
  assert.notEqual(changed.plan.graph.rules[0], start.plan.graph.rules[0])
  assert.deepEqual(changed.report.compiled, [{ id: 'Mill#turn', reason: 'edited' }])
  verify(mill(2), changed)
  const bad = mill(3)
  bad.entities[0].rules[1] = rule('load', when(event('load'), set('missing', 3)))
  assert.equal(compiler.tryCompile(bad).ok, false)
  const recovered = compiler.compile(mill(2))
  assert.equal(recovered.report.counts.reused, 3)
  verify(mill(2), recovered)
  const reset = compiler.compile(mill(2, 10))
  assert.equal(reset.report.counts.compiled, 3)
  assert.ok(reset.report.compiled.every((row) => row.reason === 'contract'))
  verify(mill(2, 10), reset)
  compiler.clear()
  assert.equal(compiler.compile(mill(2, 10)).report.counts.reused, 0)
})
test('Moved paths, changed routes, replaced registries and dynamic save sets cannot hit stale entries', () => {
  const compiler = createGameCompiler()
  compiler.compile(mill())
  const next = mill()
  next.entities[0].rules.shift()
  const moved = compiler.compile(next)
  assert.deepEqual(moved.report.removed, ['Mill#turn'])
  assert.ok(moved.report.compiled.every((item) => item.reason === 'moved'))
  assert.equal(moved.plan.accepts('turn'), false)
  const bundle = game(entity('Valve', component('x', 1), when(event('rise'), atomic(increment('x', 1)))))
  compiler.compile(bundle)
  assert.equal(compiler.compile(bundle).report.compiled[0].reason, 'dynamic')
  let binds = 0
  const op = primitive({
    id: 'lab.scale',
    version: 1,
    parameters: ['x'],
    options: z.null(),
    bind: () => {
      const factor = ++binds
      return (x) => x * factor
    },
  })
  const options = { algebra: algebra(op) }
  const read = game(
    entity('Valve', component('x', 1), when(event('read'), emit('value', op(null, ref('x'))))),
  )
  compiler.compile(read, options)
  const again = compiler.compile(read, options)
  assert.equal(again.report.compiled[0].reason, 'host')
  assert.equal(again.plan.create().send('read')[0].value, 2)
  const swapped = compiler.compile(read, { algebra: algebra(op) })
  assert.equal(swapped.report.compiled[0].reason, 'registry')
  assert.equal(binds, 3)
})

test('Reused system actions keep entity-specific slot bindings, new targeting and original event conflicts', () => {
  const source = game(
    entity('A', component('x', 1)),
    entity('B', component('x', 3)),
    system('Rise', matching('x'), when(event('rise'), increment('x', 2))),
  )
  const compiler = createGameCompiler()
  compiler.compile(source)
  const { plan, report } = compiler.compile(JSON.parse(JSON.stringify(source)))
  assert.deepEqual(report.reused, ['Rise/A#0', 'Rise/B#0'])
  const sim = plan.create()
  sim.send('rise', 1, 'B')
  assert.equal(sim.read(ref('A', 'x')), 1)
  assert.equal(sim.read(ref('B', 'x')), 5)
  sim.send('rise')
  assert.deepEqual(sim.inspect().values, { 'A.x': 3, 'B.x': 7 })
  const moved = structuredClone(source)
  moved.entities.reverse()
  const changed = compiler.compile(moved)
  assert.equal(changed.report.counts.compiled, 2)
  assert.deepEqual(changed.plan.graph, compileGame(moved).graph)
})

test('A reused pulse still makes its column follow the clock', () => {
  const lamp = (watch: Entity['rules'][number]) =>
    game(
      entity(
        'Lamp',
        component('glow', 1),
        when(event('flash'), boost(ref('glow'), 5, seconds(4), 'pulse')),
        watch,
      ),
    )
  const steady = (n: number) => lamp(when(event('ask'), emit('seen', n)))
  const compiler = createGameCompiler()
  compiler.compile(steady(1))
  const { plan, report } = compiler.compile(steady(2))
  assert.deepEqual(report.reused, ['Lamp#0'])
  assert.deepEqual(plan.graph, compileGame(steady(2)).graph)

  // An edge on a continuous signal would depend on how often it is sampled.
  const watched = lamp(when(above(ref('glow'), 3), emit('bright')))
  const expected = compileGameResult(watched)
  assert.ok(!expected.ok)
  assert.deepEqual(compiler.tryCompile(watched), expected)
})
