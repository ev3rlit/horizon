import assert from 'node:assert/strict'
import test from 'node:test'
import {
  atomic,
  at,
  compileGame,
  component,
  despawn,
  emit,
  entity,
  event,
  game,
  increment,
  payload,
  ref,
  restoreGame,
  seconds,
  sequence,
  system,
  when,
  type ProcessorNotice,
} from '../packages/engine/src/composition'
import {
  counter,
  gauge,
  histogram,
  metricProcessor,
  type MetricCollection,
} from '../packages/engine/src/metrics'

const book = metricProcessor('Hunt')
const collection: MetricCollection = {
  owner: 'Ranger',
  program: {
    version: 1,
    clock: 'simulation',
    scope: 'player',
    instruments: [
      counter('kills'),
      counter('damage', { retention: 5, maxSamples: 2 }),
      gauge('health'),
      histogram('power', { buckets: [50] }),
    ],
    views: [
      { id: 'total', metric: 'kills', op: 'sum' },
      { id: 'progress', metric: 'kills', op: 'increase', since: 'accept' },
      { id: 'battle.dps', metric: 'damage', op: 'rate', window: 5 },
      { id: 'hp', metric: 'health', op: 'max' },
    ],
    alerts: [{ id: 'complete', view: 'progress', threshold: 30, when: 'atLeast', once: true }],
  },
  collectors: [
    { output: 'kill', entity: 'Ranger', write: { kind: 'increment', metric: 'kills', value: 'output' } },
    { output: 'accepted', write: { kind: 'mark', name: 'accept' } },
    { output: 'hit', write: { kind: 'increment', metric: 'damage', value: 'output' } },
    { output: 'hit', write: { kind: 'observe', metric: 'power' } },
    { output: 'remaining', write: { kind: 'set', metric: 'health' } },
  ],
  samples: [
    { view: 'battle.dps', component: 'dps', empty: 0 },
    { view: 'progress', component: 'quest', empty: -1 },
  ],
}
const hero = entity(
  'Ranger',
  component('actions', 0),
  when(event('hunt'), atomic(increment('actions', 1), emit('kill', payload()))),
  when(
    event('start'),
    atomic(
      increment('actions', 1),
      sequence(emit('kill', 18), emit('accepted', payload()), emit('kill', 12)),
    ),
  ),
  when(event('attack'), atomic(increment('actions', 1), emit('hit', payload()), emit('remaining', 25))),
)
const ally = entity('Scout', when(event('hunt'), emit('kill', 999)))
const options = { processors: [book] }
const plan = compileGame(game(hero, ally, book.declare(collection)), options)

test('system emitters are linked to their resolved entities and rechecked on structural edits', () => {
  const fragment = book.declare({
    ...collection,
    collectors: [{ entity: 'A', output: 'hit', write: { kind: 'increment', metric: 'kills' } }],
  })
  const run = compileGame(
    game(
      fragment,
      entity('A', component('power', 1)),
      entity('B', component('power', 2)),
      system('Archer', ['power'], when(event('attack'), emit('hit', 9))),
    ),
    options,
  ).create()
  run.send('attack')
  const live = run.processor(book)
  assert.equal(live.read('total'), 1)
  const result = run.edit(despawn('A'))
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'metrics.entity')
  assert.equal(run.processor(book), live)
  assert.equal(run.edit(despawn('B')).ok, true)
  run.send('attack')
  assert.equal(live.read('total'), 2)
})

test('a game partition exposes only settled readings and restores acceptance order before replay', () => {
  const notices: ProcessorNotice[] = []
  const run = plan.create({ onNotice: (n) => notices.push(n) })
  const api = run.processor(book)
  for (const name of ['commit', 'tryCommit', 'dispose', 'snapshot']) assert.equal(name in api, false)
  assert.equal(run.readSample(ref('Hunt', 'quest')), -1)
  assert.deepEqual(plan.processors[0].reads, ['kill', 'accepted', 'hit', 'remaining'])
  const updates: string[][] = []
  api.observe((u) => updates.push([...u.changed]))
  run.send('start', 1)
  assert.equal(run.readSample(ref('Hunt', 'quest')), 12)
  assert.equal(api.baseline('progress')?.total, 18)
  assert.deepEqual(updates, [['total', 'progress']])
  const saved = JSON.parse(JSON.stringify(run.snapshot()))
  const restored = restoreGame(saved, { onNotice: (n) => notices.push(n) }, options)
  let closed = 0
  api.onClose(() => closed++)
  run.send('hunt', 18)
  assert.equal(api.read('total'), 48)
  const end = run.snapshot()
  assert.equal(run.rollback(saved).ok, true)
  assert.equal(closed, 1)
  assert.throws(() => api.read('progress'), /disposed/)
  for (const sim of [run, restored]) {
    sim.send('hunt', 18)
    assert.deepEqual(sim.snapshot(), end)
    sim.send('hunt', 1)
    assert.equal(sim.processor(book).read('progress'), 31)
  }
  assert.equal(notices.length, 3)
  for (const n of notices)
    assert.deepEqual(n, {
      processor: 'Hunt',
      name: 'complete',
      tick: 0,
      value: { id: 'complete', generation: 1, sequence: 1, tick: 0, value: 30 },
    })
  assert.equal(updates.length, 2)
})

test('deadlines drive a restored idle game with no frame polling and no new outputs', () => {
  const run = plan.create()
  run.advanceTo(10)
  run.send('attack', 100)
  run.advanceTo(12)
  run.send('attack', 50)
  const m = run.processor(book)
  assert.equal(m.read('hp'), 25)
  assert.deepEqual(
    m.series('power').map((s) => 'buckets' in s && s.buckets),
    [[1, 1]],
  )
  assert.equal(m.nextTick, 15e6)
  assert.equal(run.readSample(ref('Hunt', 'dps')), 30)
  for (const sim of [run, restoreGame(run.snapshot(), {}, options)]) {
    const changes: number[][] = []
    const reader = sim.processor(book)
    reader.subscribe('battle.dps', (v) => changes.push([reader.tick, v!]))
    assert.equal(sim.nextTick, 15e6)
    sim.advanceTo(19)
    assert.deepEqual(changes, [
      [15e6, 10],
      [17e6, 0],
    ])
    assert.equal(sim.nextTick, null)
    assert.equal(reader.tick, 19e6)
    assert.deepEqual(reader.history('damage'), [])
  }
})
test('an expiry and a scheduled replacement publish a single final value at the same tick', () => {
  const timeline = entity('Target', when(at(seconds(5)), emit('hit', 100)))
  const run = compileGame(game(hero, timeline, book.declare(collection)), options).create()
  const m = run.processor(book)
  run.send('attack', 100)
  const seen: number[] = []
  m.subscribe('battle.dps', (v) => seen.push(v!))
  run.advanceTo(5)
  assert.deepEqual(seen, [])
  assert.equal(run.nextTick, 10e6)
  run.advanceTo(10)
  assert.deepEqual(seen, [0])
})
test('a failed collector or stale mark leaves ECS, history and all other views untouched', () => {
  const run = plan.create()
  run.send('start', 1)
  run.send('attack', 100)
  run.send('attack', 50)
  const before = run.snapshot()
  for (const [event, value] of [
    ['attack', 12],
    ['hunt', -1],
    ['start', 1],
  ] as const) {
    const result = run.trySend(event, value)
    assert.ok(!result.ok)
    assert.match(result.error.code, /^metrics\.(maxSamples|counter|generation)$/)
    assert.deepEqual(run.snapshot(), before)
    assert.equal(run.read(ref('Ranger', 'actions')), 3)
  }
  run.advanceTo(5)
  run.send('attack', 80)
  assert.equal(run.processor(book).read('battle.dps'), 16)
})
test('malformed ownership, clock and collector dependencies fail before displacing a live branch', () => {
  const run = plan.create()
  run.advanceTo(1)
  const live = run.processor(book)
  for (const field of [{ tick: 0 }, { owner: 'Scout' }]) {
    const invalid = JSON.parse(JSON.stringify(run.snapshot()))
    Object.assign(invalid.processors[0].state, field)
    assert.equal(run.rollback(invalid).ok, false)
    assert.equal(run.processor(book), live)
  }
  for (const change of [
    { output: 'typo' },
    { entity: 'Missing' },
    { entity: 'Scout', output: 'accepted' },
    { write: { kind: 'set', metric: 'kills' } },
    { write: { kind: 'increment', metric: 'kills', value: -1 } },
    { write: { kind: 'increment', metric: 'missing' } },
    { write: { kind: 'mark', name: 'missing' } },
  ] as const) {
    const altered = { ...collection, collectors: [{ ...collection.collectors[0], ...change }] }
    assert.throws(() => compileGame(game(hero, ally, book.declare(altered)), options), /metrics\./)
  }
  const raw = JSON.parse(JSON.stringify(book.declare(collection)))
  raw.processors[0].parameters.program.clock = 'wall'
  assert.throws(() => compileGame(game(hero, raw), options))
})
test('failed notice delivery is committed and a reload cannot emit the same completion again', () => {
  const observed: string[] = []
  const run = plan.create({
    onNotice() {
      throw Error('offline')
    },
  })
  run.processor(book).observe((u) => observed.push(...u.events.map((e) => e.id)))
  run.send('start', 1)
  const result = run.trySend('hunt', 18)
  assert.ok(!result.ok)
  assert.equal(result.error.context.committed, true)
  assert.equal(run.processor(book).lastEvent('complete')?.value, 30)
  assert.deepEqual(observed, ['complete'])
  const restored = restoreGame(
    run.snapshot(),
    { onNotice: () => assert.fail('already complete') },
    options,
  )
  restored.send('hunt', 1)
  assert.equal(restored.processor(book).read('progress'), 31)
})
