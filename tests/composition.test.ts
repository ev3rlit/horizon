import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import {
  P,
  above,
  add,
  at,
  below,
  boost,
  chance,
  compileGame,
  component,
  compose,
  defineFeature,
  derive,
  empty,
  emit,
  entity,
  equals,
  event,
  every,
  executionOrder,
  game,
  gameSchema,
  guard,
  increment,
  matching,
  maximum,
  minimum,
  multiply,
  override,
  payload,
  percent,
  ref,
  seconds,
  set,
  sine,
  system,
  when,
  library,
  type Output,
  type Trace,
} from '../packages/engine/src/composition'

const vitality = defineFeature(z.strictObject({ max: z.number().positive() }), ({ max }) =>
  compose(
    component('hp', max),
    derive('ratio', multiply(ref('hp'), 1 / max)),
    when(event('hit'), set('hp', maximum(0, add(ref('hp'), multiply(-1, payload()))))),
    when(below(ref('ratio'), 0.3), emit('danger', ref('hp'))),
  ),
)

test('The public extension library expands data to the same composable parts as typed factories', () => {
  const resistance = defineFeature(
    z.strictObject({ value: z.string().transform(Number) }),
    ({ value }) => component('armor', value),
  )
  const features = library({ vitality, resistance })
  const unit = features.expand({
    version: 1,
    compose: [
      { use: 'vitality', options: { max: 100 } },
      { use: 'resistance', options: { value: '50' } },
    ],
  })
  const squad = game(entity('Scout', unit))
  assert.deepEqual(squad, game(entity('Scout', vitality({ max: 100 }), resistance({ value: '50' }))))
  const reinforcements = game(entity('Guide', vitality({ max: 105 })))
  const whole = game(squad, reinforcements)
  assert.deepEqual(whole, game(game(squad, game()), game(reinforcements)))
  assert.deepEqual(compileGame(whole).create().query('hp'), ['Scout', 'Guide'])
  assert.throws(() => library({}))
  assert.throws(() => features.expand({ version: 1, compose: [{ use: 'toString', options: {} }] }))
})

test('Composition is associative, has an identity, and distinguishes replacement from duplication', () => {
  const a = vitality({ max: 100 }),
    b = component('shield', 10),
    c = component('armor', 25)
  assert.deepEqual(compose(a, compose(b, c)), compose(compose(a, b), c))
  assert.deepEqual(compose(empty(), a, empty()), a)
  assert.throws(() => vitality({ max: 0 }))
  assert.throws(() => entity('Scout', b, b), /중복/)
  assert.throws(() => entity('Scout', override(b)), /교체/)
  const elite = entity('Elite', a, b, override(component('shield', 80)))
  const run = compileGame(game(elite)).create()
  assert.equal(run.read(ref('Elite', 'shield')), 80)
  assert.equal(run.read(ref('Elite', 'hp')), 100)
})

test('TypeScript declarations are data and compiled plans own immutable input snapshots', () => {
  const source = game(entity('Scout', vitality({ max: 100 })))
  const plan = compileGame(source)
  assert.deepEqual(JSON.parse(JSON.stringify(plan.ir)), source)
  source.entities[0].id = 'Other'
  assert.equal(plan.ir.entities[0].id, 'Scout')
  assert.throws(() => plan.ir.entities.pop())
  assert.throws(() => plan.graph.order.reverse())
  assert.deepEqual(
    gameSchema.toJSONSchema({ io: 'input' }),
    JSON.parse(readFileSync('docs/schemas/game.schema.json', 'utf8')),
  )
  assert.throws(() => compileGame({ ...source, exec: () => 1 }), /직렬화/)
  assert.throws(() => compileGame({ ...source, exec: 'javascript' }))
  const bad: unknown[] = []
  bad.push(bad)
  assert.throws(() => compileGame(bad), /깊이/)
})

test('Units and numeric ranges cannot silently cross the declaration boundary', () => {
  assert.equal(P(0.3), percent(30))
  for (const n of [-1, 1.1, NaN, Infinity]) assert.throws(() => P(n))
  for (const n of [-1, NaN, Infinity]) assert.throws(() => seconds(n))
  assert.throws(() => game(entity('Timer', when(every(seconds(0)), emit('tick')))))
  assert.throws(() => game(entity('Timer', when(at(seconds(0)), chance(P(1))))))
  if (false) {
    // @ts-expect-error Branded seconds are not probabilities.
    chance(seconds(1), emit('tick'))
    // @ts-expect-error A probability is not a duration.
    boost('hp', 10, percent(30))
    // @ts-expect-error A validated feature exposes its input type.
    vitality({ max: '100' })
    // @ts-expect-error Systems cannot be placed inside effects.
    when(event('hit'), entity('Enemy'))
  }
})

test('Invalid references, writers and feedback loops fail before running native effects', () => {
  const bad = [
    game(entity('A'), entity('A')),
    game(entity('A', derive('hp', ref('unknown')))),
    game(entity('A', derive('hp', 0), when(event('hit'), set('hp', 1)))),
    game(entity('A', derive('hp', payload()))),
    game(entity('A', when(every(seconds(1)), emit('tick', payload())))),
    game(entity('A'), system('Regenerate', matching('hp'), when(event('tick'), increment('hp', 1)))),
    game(entity('A', derive('a', ref('B', 'b'))), entity('B', derive('b', ref('A', 'a')))),
    game(entity('A', component('hp', 0), when(below(ref('hp'), 1), set('hp', 2)))),
    game(entity('A', derive('wave', sine(seconds(4))), when(above(ref('wave'), 0), emit('peak')))),
  ]
  for (const item of bad) assert.throws(() => compileGame(item))
  assert.throws(() => executionOrder(new Map([['unknown', ['missing']]])), /missing/)
  assert.throws(
    () =>
      executionOrder(
        new Map([
          ['A', ['B']],
          ['B', ['A']],
        ]),
      ),
    /A → B → A/,
  )
  assert.deepEqual(
    executionOrder(
      new Map([
        ['C', ['B', 'A']],
        ['B', ['A']],
        ['A', []],
      ]),
    ),
    ['A', 'B', 'C'],
  )
})

test('Column storage joins only entities with all components, and targeted events stay local', () => {
  const scout = vitality({ max: 100 })
  const plan = compileGame(
    game(
      entity('A', scout),
      entity('B', scout, component('regen', 3)),
      entity('C', component('regen', 0)),
      system(
        'Regen',
        matching('hp', 'regen'),
        when(every(seconds(1)), set('hp', minimum(100, add(ref('hp'), ref('regen'))))),
      ),
    ),
  )
  const outputs: Output[] = []
  const sim = plan.create({ onEmit: (e) => outputs.push(e) })
  const other = plan.create()
  assert.deepEqual(sim.query('hp', 'regen'), ['B'])
  assert.deepEqual(
    plan.graph.columns.map((c) => [c.component, c.offset, c.entities]),
    [
      ['hp', 0, ['A', 'B']],
      ['ratio', 2, ['A', 'B']],
      ['regen', 4, ['B', 'C']],
    ],
  )
  assert.throws(() => sim.send('hit', 1, 'C'))
  assert.throws(() => sim.send('typo'))
  assert.throws(() => sim.send('hit', NaN))
  sim.send('hit', 71, 'B')
  sim.send('hit', 1, 'B')
  assert.deepEqual(
    outputs.map((o) => [o.entity, o.name, o.value]),
    [['B', 'danger', 29]],
  )
  assert.equal(sim.read(ref('A', 'hp')), 100)
  assert.equal(other.read(ref('B', 'hp')), 100)
  sim.advanceTo(1)
  assert.equal(sim.read(ref('B', 'hp')), 31)
  sim.send('hit', 5)
  assert.equal(sim.read(ref('A', 'hp')), 95)
  assert.equal(outputs.length, 2)
  assert.equal(outputs[1].value, 26)
  assert.equal(outputs[1].time, 1)
})

test('A diamond reads one settled snapshot and never notifies unrelated subscribers', () => {
  const trace: Trace[] = [],
    seen: number[][] = []
  const plan = compileGame(
    game(
      entity(
        'Gauge',
        derive('total', add(ref('twice'), ref('triple'))),
        derive('twice', multiply(ref('Feed', 'power'), 2)),
        derive('triple', multiply(ref('Feed', 'power'), 3)),
        derive('unused', 6),
      ),
      entity(
        'Feed',
        component('power', 1),
        when(event('change'), set('power', payload()), increment('power', 1)),
      ),
    ),
  )
  const sim = plan.create({ onChange: (t) => trace.push(t) })
  const stop = sim.subscribe(ref('Gauge', 'total'), (now, before) => {
    seen.push([now, before])
    assert.throws(() => sim.send('change'), /재진입/)
  })
  sim.subscribe(ref('Gauge', 'unused'), () => assert.fail('unrelated'))
  const getter = sim.reader(ref('Gauge', 'total'))
  assert.equal(getter(), 5)
  sim.send('change', 3)
  assert.equal(getter(), 20)
  assert.equal(trace.filter((e) => e.target === 'Gauge.total').length, 1)
  sim.send('change', 3)
  stop()
  sim.send('change', 1)
  assert.deepEqual(seen, [[20, 5]])
  assert.equal(getter(), 10)
})

test('Overlapping boosts expire independently and preserve base edits, including exact tick ties', () => {
  const outputs: Output[] = []
  const sim = compileGame(
    game(
      entity(
        'Scout',
        component('hp', 100),
        when(at(seconds(0)), boost('hp', 10, seconds(0.3))),
        when(at(seconds(0.1)), boost('hp', 7, seconds(0.1))),
        when(at(seconds(0.15)), increment('hp', -20)),
        when(at(seconds(0.3)), emit('expired', ref('hp'))),
      ),
    ),
  ).create({ onEmit: (e) => outputs.push(e) })
  const hp = sim.reader(ref('Scout', 'hp'))
  assert.equal(hp(), 110)
  sim.advanceTo(0.1)
  assert.equal(hp(), 117)
  sim.advanceTo(0.15)
  assert.equal(hp(), 97)
  sim.advanceTo(0.2)
  assert.equal(hp(), 90)
  sim.advanceTo(0.1 + 0.2)
  assert.equal(hp(), 80)
  assert.equal(outputs[0].value, 80)
  assert.equal(sim.inspect().boosts.length, 0)
  assert.equal(sim.inspect().next, null)
  assert.throws(() => sim.advanceTo(0.1))
})

test('Seeded chance, timer ticks and pulses are independent of frame rate and unrelated rules', () => {
  function play(fps: number, seed: number, extra: boolean) {
    const stream: number[] = []
    const program = game(
      extra ? entity('Dust', when(every(seconds(0.2)), chance(P(0.3), emit('dust')))) : empty(),
      entity(
        'Snow',
        component('gust', 1),
        derive('shadow', multiply(-2, ref('gust'))),
        when(
          every(seconds(0.1)),
          chance(P(0.5), boost('gust', 1, seconds(0.35), 'pulse'), emit('snow')),
        ),
        when(every(seconds(0.2)), guard(equals(1, 1), chance(P(0), emit('never')))),
      ),
    )
    const simulation = compileGame(program).create({
      seed,
      onEmit: ({ name, time }) => {
        if (name === 'snow') stream.push(time)
        assert.notEqual(name, 'never')
      },
    })
    for (let i = 1; i < fps * 10; i++) simulation.advanceTo(i / fps)
    simulation.advanceTo(10)
    return { stream, values: simulation.inspect().values }
  }
  const a = play(24, 42, false)
  assert.ok(a.stream.length > 12 && a.stream.length < 88)
  assert.deepEqual(play(60, 42, true), a)
  assert.deepEqual(play(0, 42, false), a)
  assert.notDeepEqual(play(24, 43, false), a)
})

test('Target routing keeps every local/system rule in broadcast order, including replays', () => {
  const listener = (id: string) =>
    entity(
      id,
      component('count', 0),
      when(event('step'), increment('count', 1)),
      when(event('step'), emit('local', ref('count'))),
    )
  const plan = compileGame(
    game(
      listener('Left'),
      listener('Right'),
      system('Boot', matching('count'), when(event('step'), emit('global', ref('count')))),
    ),
  )
  assert.ok(plan.accepts('step', 'Left'))
  assert.ok(!plan.accepts('step', 'Absent'))
  const order: string[] = []
  const run = plan.create({
    inputs: [{ at: 1, event: 'step', entity: 'Right' }],
    onEmit: (o) => order.push([o.entity, o.name, o.value].join('/')),
  })
  run.send('step')
  run.advanceTo(1)
  run.send('step', 1, 'Left')
  assert.deepEqual(order, [
    'Left/local/1',
    'Right/local/1',
    'Left/global/1',
    'Right/global/1',
    'Right/local/2',
    'Right/global/2',
    'Left/local/2',
    'Left/global/2',
  ])
  assert.throws(() => run.send('step', 1, 'Absent'))
})
