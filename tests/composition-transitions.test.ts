import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { marker, playhead, playWhen, compilePlayhead } from '../packages/engine/src/animation'
import {
  add,
  after,
  at,
  above,
  attach,
  atomic,
  boost,
  bounds,
  changed,
  component,
  compileGame,
  compileGameResult,
  cue,
  decreased,
  derive,
  dynamic,
  emit,
  entity,
  equals,
  event,
  game,
  gameTick,
  guard,
  increased,
  increment,
  matching,
  multiply,
  onError,
  payload,
  recover,
  ref,
  reject,
  related,
  relation,
  restoreGame,
  restoreGameResult,
  rule,
  seconds,
  sequence,
  set,
  system,
  when,
  type Output,
  type Result,
} from '../packages/engine/src/composition'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail('Expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}

const before = payload('before')
const afterValue = payload('after')
const hp = ref('Hiker', 'health')
const player = entity(
  'Hiker',
  component('health', 100, bounds(0, 100)),
  when(event('adjust'), increment('health', payload())),
)
const picture = game(
  player,
  entity(
    'HUD',
    relation('subject', 'Hiker'),
    when(changed(hp), emit('was', before), emit('now', afterValue)),
    when(decreased(related('subject', 'health')), emit('hurt', add(before, multiply(-1, afterValue)))),
    when(increased(hp), emit('heal', add(afterValue, multiply(-1, before)))),
  ),
)

test('Change fields describe effective bounded values, not attempted inputs, and never fire on initialization', () => {
  for (const source of [
    picture,
    JSON.parse(JSON.stringify(picture)),
    parse(stringify(picture, { aliasDuplicateObjects: false })),
  ]) {
    const plan = compileGame(source)
    const observations: Output[] = []
    const run = plan.create({ onEmit: (o) => observations.push(o) })
    assert.equal(observations.length, 0)
    const send = (delta: number) => run.send('adjust', delta, 'Hiker').map((o) => [o.name, o.value])
    assert.deepEqual(send(5), [])
    assert.deepEqual(send(-20), [
      ['was', 100],
      ['now', 80],
      ['hurt', 20],
    ])
    assert.deepEqual(send(-100), [
      ['was', 80],
      ['now', 0],
      ['hurt', 80],
    ])
    assert.deepEqual(send(0), [])
    assert.deepEqual(send(3), [
      ['was', 0],
      ['now', 3],
      ['heal', 3],
    ])
    assert.deepEqual(send(4), [
      ['was', 3],
      ['now', 7],
      ['heal', 4],
    ])
    const replay = value(
      plan.replay({
        through: 2,
        inputs: [5, -20, -100, 0, 3, 4].map((delta) => cue(seconds(0), 'adjust', delta)),
      }),
    )
    assert.deepEqual(
      [...replay].flatMap((f) => f.outputs),
      observations,
    )
    const rows = plan.graph.rules.filter((r) => r.trigger.kind === 'changed')
    assert.equal(rows.length, 3)
    assert.ok(rows.every((r) => r.watches?.join() === 'Hiker.health'))
    assert.equal(plan.accepts('changed'), false)
  }
})

test('Simultaneous writes and reactions coalesce to the settled value. Sequence stages retain their own boundaries', () => {
  const plan = compileGame(
    game(
      entity(
        'Meter',
        component('count', 0),
        component('cancel', 0),
        when(event('netZero'), increment('count', 1), set('cancel', 1)),
        when(above(ref('cancel'), 0), increment('count', -1)),
        when(event('both'), increment('count', 3), increment('count', 7)),
        when(event('steps'), sequence(increment('count', 3), increment('count', -3))),
        when(changed(ref('count')), emit('before', before), emit('after', afterValue)),
      ),
    ),
  )
  const run = plan.create()
  assert.deepEqual(run.send('netZero'), [])
  assert.deepEqual(
    run.send('both').map((o) => o.value),
    [0, 10],
  )
  assert.deepEqual(
    run.send('steps').map((o) => o.value),
    [10, 13, 13, 10],
  )
})

test('Only the watched column wakes a reaction. A derived diamond observes the latest sampled clock and unrelated column exactly once', () => {
  const run = compileGame(
    game(
      entity(
        'Room',
        component('east', 2),
        component('west', 3),
        component('rate', 1),
        derive('total', add(ref('east'), ref('west'))),
        when(event('quote'), set('rate', payload())),
        when(event('join'), increment('east', 2), increment('west', 3)),
        when(
          changed(ref('total')),
          emit('start', before),
          emit('price', multiply(ref('rate'), afterValue)),
          emit('time', gameTick()),
        ),
      ),
    ),
  ).create()
  assert.deepEqual(run.send('quote', 4), [])
  run.advanceToTick(790)
  assert.deepEqual(
    run.send('join').map((o) => o.value),
    [5, 40, 790],
  )
})

test('The transition record belongs to the reaction through deferred work and snapshot transport, including nested reactions', () => {
  const source = game(
    player,
    entity(
      'Score',
      component('total', 0),
      when(
        decreased(hp),
        sequence(increment('total', before), after(seconds(0.5), emit('hp', afterValue))),
      ),
      when(changed(ref('total')), after(seconds(0.25), emit('score', before))),
    ),
  )
  const run = compileGame(source).create()
  run.send('adjust', -10)
  run.send('adjust', -15)
  const saved = run.snapshot()
  assert.deepEqual(
    saved.flow.nodes
      .map((n) => ('payload' in n ? n.payload : undefined))
      .filter(Boolean)
      .some((v) => typeof v === 'object' && v.after === 90),
    true,
  )
  const log: Output[] = []
  const copy = restoreGame(JSON.parse(JSON.stringify(saved)), { onEmit: (o) => log.push(o) })
  copy.advanceTo(1)
  assert.deepEqual(
    log.map((o) => [o.name, o.value]),
    [
      ['score', 0],
      ['score', 100],
      ['hp', 90],
      ['hp', 75],
    ],
  )
  const broken = structuredClone(saved)
  const node = broken.flow.nodes.find((n) => 'payload' in n)
  assert.ok(node && 'payload' in node)
  node.payload = { before: 0 }
  problem(restoreGameResult(broken), 'runtime.continuation')
})

test('Atomic rejection undoes changes, triggered output, deadlines and playback controls. A later hit at the same tick can still start', () => {
  const head = compilePlayhead(
    playhead('Kick', playWhen(decreased(hp)), marker(seconds(0.1), emit('hit', gameTick()))),
  )
  const plan = compileGame(
    game(
      entity(
        'Hiker',
        player,
        component('lock', 1),
        when(
          event('try'),
          recover(
            atomic(
              sequence(increment('health', -1), guard(equals(ref('lock'), 1), reject('target.busy'))),
            ),
            onError('target.busy', emit('denied')),
          ),
        ),
        when(event('unlock'), set('lock', 0)),
        when(decreased(ref('health')), emit('decline', before)),
      ),
      head.entity,
    ),
  )
  const log: Output[] = []
  const run = plan.create({ onEmit: (o) => log.push(o) })
  run.advanceTo(0.01)
  assert.deepEqual(
    run.send('try').map((o) => o.name),
    ['denied'],
  )
  assert.equal(run.nextTick, null)
  assert.equal(run.read(hp), 100)
  run.send('unlock')
  run.send('try')
  assert.equal(run.nextTick, 110000)
  run.advanceTo(0.06)
  run.send('try')
  assert.equal(run.nextTick, 160000)
  run.advanceTo(1)
  assert.deepEqual(
    log.map((o) => [o.name, o.value]),
    [
      ['denied', 1],
      ['decline', 100],
      ['decline', 99],
      ['hit', 160000],
    ],
  )
})

test('Synchronous reaction failure follows the write route, remains catchable and preserves old state', () => {
  const plan = compileGame(
    game(
      entity(
        'Room',
        component('n', 3),
        rule(
          'ask',
          when(
            event('ask'),
            recover(set('n', payload()), onError('node.cold', emit('blocked', payload()))),
          ),
        ),
        when(decreased(ref('n')), reject('node.cold')),
      ),
    ),
  )
  const route = value(plan.failurePaths('Room#ask')).rules[0].handled.find((r) => r.code === 'node.cold')
  assert.equal(route?.via?.component, 'Room.n')
  const run = plan.create()
  for (const n of [1, 2, 0]) {
    assert.deepEqual(
      run.send('ask', n).map((o) => [o.name, o.value]),
      [['blocked', n]],
    )
    assert.equal(run.read(ref('Room', 'n')), 3)
  }
})

test('A held modifier changes a discrete value at activation and expiry. Restoring a matching ECS row emits no synthetic transition', () => {
  const source = game(
    entity('A', component('speed', 5)),
    entity('B', component('other', 0)),
    dynamic(
      system(
        'Watch',
        matching('speed'),
        when(event('boost'), boost('speed', 2, seconds(0.5))),
        when(changed(ref('speed')), emit('speed', afterValue)),
      ),
    ),
  )
  const log: Output[] = []
  const obs = { onEmit: (o: Output) => log.push(o) }
  const run = compileGame(source).create(obs)
  run.send('boost', 1, 'A')
  run.advanceTo(0.25)
  value(run.edit(attach('B', component('speed', 3))))
  const next = restoreGame(run.snapshot(), obs)
  next.advanceTo(0.5)
  next.send('boost', 1, 'B')
  assert.deepEqual(
    log.map((o) => [o.entity, o.time, o.value]),
    [
      ['A', 0, 7],
      ['A', 0.5, 5],
      ['B', 0.5, 5],
    ],
  )
})

test('A change trigger rejects self-cycles, sampled time, hidden waits in atomic use and unknown record fields at compilation', () => {
  const row = (...rules: ReturnType<typeof when>[]) =>
    game(entity('Meter', component('value', 0), ...rules))
  const change = changed(ref('value'))
  problem(compileGameResult(row(when(change, increment('value', 1)))), 'composition.invalid')
  const hidden = compileGameResult(
    row(when(event('put'), atomic(set('value', 1))), when(change, after(seconds(1), emit('note')))),
  )
  problem(hidden, 'atomic.unsupported')
  const analog = compileGameResult(
    row(when(at(seconds(1)), boost('value', 1, seconds(0.1), 'pulse')), when(change, emit('pulse'))),
  )
  problem(analog, 'reactive.continuous')
  const missing = problem(
    compileGameResult(row(when(changed(ref('unknown')), emit('note')))),
    'composition.invalid',
  )
  assert.deepEqual(missing.path.slice(-3), ['trigger', 'source', 'component'])
  const fields = problem(
    compileGameResult(row(when(change, emit('note', payload('from'))))),
    'input.unknownField',
  )
  assert.deepEqual(fields.path.slice(-2), ['value', 'field'])
})

test('Impossible direction and out-of-bound before/after records cannot be injected through a pending wait', () => {
  const plan = compileGame(
    game(
      entity('Hiker', player, when(decreased(ref('health')), after(seconds(0.1), emit('was', before)))),
    ),
  )
  const run = plan.create()
  run.send('adjust', -10)
  for (const payload of [
    { before: 80, after: 90 },
    { before: 75, after: 75 },
    { before: 110, after: 95 },
    { before: 100, after: -1 },
  ]) {
    const data = structuredClone(run.snapshot())
    const node = data.flow.nodes.find((n) => 'payload' in n)
    assert.ok(node && 'payload' in node)
    node.payload = payload
    const error = problem(plan.tryRestore(data), 'runtime.continuation')
    assert.ok(error.path.includes('payload'))
  }
})
