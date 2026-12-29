import test from 'node:test'
import assert from 'node:assert/strict'
import {
  atRevision,
  add,
  after,
  at,
  boost,
  chance,
  changed,
  compileGame,
  component,
  cue,
  derive,
  divide,
  emit,
  entity,
  event,
  every,
  functions,
  game,
  increment,
  invoke,
  lambda,
  multiply,
  P,
  payload,
  records,
  ref,
  replaceFunction,
  seconds,
  spawn,
  when,
  type SimulationOptions,
} from 'everlight-engine/composition'
import { z } from 'zod'
import { createLiveGame } from '../../packages/engine/src/live/game.js'

const hit = { operation: { kind: 'event', id: 'hit', value: 10 } }
const bound = '/functions/critical/bound/rate'
const body = '/functions/scaled/body'
const timesThree = lambda(['amount', 'rate'], ({ amount, rate }) => multiply(amount, add(rate, 1)))
const replacement = (path: string, value: unknown) => ({ op: 'replace', path, value })
const variants = [replacement(bound, 3), replacement(body, timesThree.body)]
const sample = (owner: ReturnType<typeof createLiveGame>) => {
  const { hp, power } = owner.observe().observed.Hero
  return [hp, power]
}

for (const variant of variants) {
  test(
    'LR07 · both authored calls rebind at the same tick and undo keeps the current hp ' + variant.path,
    () => {
      const effects: unknown[] = []
      const s = createLiveGame('arena', { onEmit: (e) => effects.push(e) })
      try {
        const baseline = s.source()
        const calls = s.query({ source: { path: body } })
        assert.deepEqual(calls.functions, ['scaled', 'critical'])
        assert.equal(calls.callers.length, 2)
        assert.ok(calls.callers.every((p) => compileGame(baseline).declarationOf(p).calls.length === 2))
        s.execute({ operation: { kind: 'advance', tick: 120 } })
        s.execute(hit)
        assert.deepEqual(sample(s), [80, 160])
        const original = s.checkpoint()
        const result = s.apply({
          baseRevision: 0,
          patch: [{ op: 'test', path: bound, value: 2 }, variant],
        })
        assert.equal(result.tick, 120)
        assert.equal(result.revision, 1)
        assert.equal(effects.length, 1)
        assert.deepEqual(sample(s), [80, 240])
        assert.deepEqual(s.apply({ baseRevision: 1, patch: [variant] }).changed, [])
        assert.equal(s.observe().revision, 1)
        assert.equal(s.query({ source: { path: bound } }).value, variant.path === bound ? 3 : 2)
        assert.deepEqual(
          s.query({ source: { path: body } }).value,
          variant.path === body ? timesThree.body : baseline.functions!.scaled.body,
        )
        s.execute(hit)
        assert.deepEqual(sample(s), [50, 150])
        const checkpoint = s.checkpoint()
        assert.throws(() => createLiveGame('arena', { source: baseline, checkpoint }), /snapshot.plan/)
        assert.throws(
          () => createLiveGame('arena', { source: s.source(), checkpoint: original }),
          /snapshot.plan/,
        )
        const restored = createLiveGame('arena', {
          source: s.source(),
          checkpoint,
          onEmit: (e) => effects.push(e),
        })
        assert.deepEqual(sample(restored), [50, 150])
        restored.close()
        assert.throws(() => s.apply({ baseRevision: 0, history: 'undo' }))
        s.apply({ baseRevision: 1, history: 'undo' })
        assert.deepEqual(sample(s), [50, 100])
        assert.deepEqual(s.source(), baseline)
        s.apply({ baseRevision: 2, history: 'redo' })
        assert.deepEqual(sample(s), [50, 150])
        assert.equal(effects.length, 2)
        assert.equal(s.observe().revision, 3)
        const fresh = createLiveGame('arena', { source: s.source() })
        assert.deepEqual(sample(fresh), [100, 300])
        fresh.execute({ operation: { kind: 'event', id: 'hit', value: 7 } })
        assert.deepEqual(sample(fresh), [79, 237])
        fresh.close()
      } finally {
        s.close()
      }
    },
  )
}

test('LR08 · incompatible definitions and invalid patches cannot consume history or affect play', () => {
  const s = createLiveGame()
  try {
    s.execute(hit)
    const original = s.source()
    const saved = s.checkpoint()
    const invalid = [
      [replacement(body, invoke('absent', 1))],
      [replacement(body, invoke('critical', 1))],
      [replacement('/functions/critical/body', invoke('scaled', 1))],
      [replacement('/functions/nope/body', 5)],
      [replacement('/functions/critical/bound/other', 3)],
      [replacement('/functions/critical/parameters', [])],
      [replacement(body, emit('extra', 1))],
      [replacement(body, ref('hp'))],
      [replacement(body, 123)],
      [replacement(bound, Number.MAX_VALUE)],
      [replacement(bound, 3), { op: 'test', path: bound, value: 2 }],
      [replacement(body, divide(1, 0))],
    ]
    for (const patch of invalid) {
      assert.throws(() => s.apply({ baseRevision: 0, patch }), JSON.stringify(patch))
      assert.strictEqual(s.source(), original)
      assert.deepEqual(s.checkpoint(), saved)
      assert.equal(s.observe().stateVersion, 1)
    }
    assert.throws(() => s.apply({ baseRevision: 0, history: 'undo' }))
    s.execute(hit)
    assert.deepEqual(sample(s), [60, 120])
  } finally {
    s.close()
  }
})

const hp = ref('Pilot', 'hp')
const power = ref('Pilot', 'power')
const twice = lambda(['n'], ({ n }) => multiply(n, 2))
const triple = lambda(['n'], ({ n }) => multiply(n, 3))
const pilot = entity(
  'Pilot',
  component('hp', 100),
  derive('power', invoke('scale', ref('hp'))),
  when(event('hit'), increment('hp', multiply(-1, invoke('scale', payload())))),
  when(changed(ref('power')), emit('change')),
  when(event('arm'), after(seconds(1), emit('ready', payload()))),
  when(event('lift'), boost('hp', 5, seconds(2))),
  when(every(seconds(0.25)), chance(P(0.5), emit('noise'))),
  when(at(seconds(0.5)), emit('once')),
)
const plan = compileGame(game(functions({ scale: twice, other: twice }), pilot))

function start() {
  const outputs: unknown[] = []
  const record = (item: unknown) => outputs.push(item)
  const observers: SimulationOptions = { onEmit: record, onEffect: record, onDecision: record }
  const s = plan.create({
    seed: 71,
    inputs: [cue(seconds(0.1), 'lift'), cue(seconds(0.500001), 'hit', 10)],
    ...observers,
  })
  s.send('arm', 4)
  s.advanceTo(0.5)
  return { s, outputs }
}

test('LR08 · pending inputs, waits, timer origin, active modifiers, PRNG and handles survive re-link', () => {
  const { s, outputs } = start(),
    control = start()
  const before = s.snapshot()
  assert.equal(before.flow.waits.length, 1)
  assert.equal(before.cursor, 1)
  assert.equal(before.modifiers.length, 1)
  assert.ok(before.streams.length)
  const handle = s.handle('Pilot')
  const changes: number[] = []
  const stop = s.subscribe(power, (x) => changes.push(x))
  assert.ok(s.edit(atRevision(s.generation), replaceFunction('scale', triple)).ok)
  assert.deepEqual(changes, [315])
  assert.ok(s.alive(handle))
  assert.deepEqual(outputs, control.outputs)
  const state = (sample: ReturnType<typeof s.snapshot>) => {
    const { flow, timers, inputs, cursor, streams, tick, modifiers, births, generations, seed } = sample
    return { flow, timers, inputs, cursor, streams, tick, modifiers, births, generations, seed }
  }
  assert.deepEqual(state(s.snapshot()), state(before))
  const restored = compileGame(s.ir).restore(s.snapshot())
  for (const tick of [500001, 1_000_000, 2_100_000, 5_000_000]) {
    s.advanceToTick(tick)
    restored.advanceToTick(tick)
    control.s.advanceToTick(tick)
    assert.deepEqual(s.snapshot(), restored.snapshot())
    assert.deepEqual(state(s.snapshot()), state(control.s.snapshot()))
    assert.deepEqual(outputs, control.outputs)
  }
  assert.equal(s.read(hp), 70)
  assert.equal(control.s.read(hp), 80)
  assert.deepEqual(changes, [315, 225, 210])
  stop()
  const prior = s.snapshot()
  for (const failure of [
    [atRevision(1), replaceFunction('scale', twice)],
    [replaceFunction('scale', twice), spawn(entity('Visitor', component('hp', 7)))],
    [replaceFunction('scale', twice), replaceFunction('scale', twice)],
    [
      replaceFunction(
        'scale',
        lambda(['m'], ({ m }) => multiply(m, 2)),
      ),
    ],
    [replaceFunction('absent', twice)],
  ]) {
    assert.equal(s.edit(failure).ok, false)
    assert.deepEqual(s.snapshot(), prior)
  }
  s.dispose()
  restored.dispose()
  control.s.dispose()
})

test('LR08 · pending work due now stays pending, listener delivery failures leave the new plan committed', () => {
  const run = plan.prepare({ inputs: [cue(seconds(0), 'hit', 10)] })
  const stop = run.subscribe(power, () => {
    throw Error('offline')
  })
  const result = run.edit(replaceFunction('scale', triple))
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'delivery.failed')
  assert.equal(result.error.context.committed, true)
  stop()
  assert.equal(run.snapshot().cursor, 0)
  assert.equal(run.read(power), 300)
  run.advanceToTick(0)
  assert.equal(run.read(hp), 70)
  assert.equal(run.read(power), 210)
  run.dispose()
})

test('A started continuation cannot silently acquire new instructions before it resumes', () => {
  const pending = compileGame(
    game(
      functions({ scale: twice }),
      entity(
        'Gem',
        when(event('charge'), after(seconds(1), emit('payout', invoke('scale', payload())))),
      ),
    ),
  )
  const values: number[] = []
  const run = pending.create({ onEmit: (row) => values.push(row.value) })
  run.send('charge', 10)
  const before = run.snapshot()
  const denied = run.edit(replaceFunction('scale', triple))
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'live.incompatible')
  assert.deepEqual(run.snapshot(), before)
  run.advanceTo(1)
  assert.deepEqual(values, [20])
  assert.ok(run.edit(replaceFunction('scale', triple)).ok)
  run.send('charge', 10)
  run.advanceTo(2)
  assert.deepEqual(values, [20, 30])
  run.dispose()
})

test('A listener queues the next command behind the same-tick replacement receipt', async (t) => {
  const { openSession } = await import('everlight-engine/live')
  const session = openSession({ session: 'game-boundary' })
  t.after(() => session.close())
  session.grant('client', { writer: 'author', permissions: ['read', 'play', 'edit'] })
  let follow: Promise<unknown> | undefined
  const owner = createLiveGame('arena', {
    onChange(info) {
      if (info.target === 'Hero.power' && info.after === 240) follow = send('execute', 3, hit)
    },
  })
  const target = session.register(owner)
  async function send(method: string, sequence: number, payload: object) {
    const params = { target, changeId: { writer: 'author', sequence }, ...payload }
    const reply = await session.dispatch(
      JSON.stringify({ jsonrpc: '2.0', id: sequence, method: 'live.' + method, params }),
      'client',
    )
    assert.ok(reply && !Array.isArray(reply) && 'result' in reply)
    const { status, order, observed } = reply.result as {
      status: string
      order: number
      observed: unknown
    }
    return [status, order, observed]
  }
  assert.deepEqual(await send('execute', 1, hit), ['applied', 1, { Hero: { hp: 80, power: 160 } }])
  assert.deepEqual(await send('apply', 2, { baseRevision: 0, patch: [variants[0]] }), [
    'applied',
    2,
    { Hero: { hp: 80, power: 240 } },
  ])
  assert.deepEqual(await follow, ['applied', 3, { Hero: { hp: 50, power: 150 } }])
  assert.equal(owner.observe().tick, 0)
  assert.equal(owner.observe().hits, 2)
})

test('LR08 · each failed candidate preserves the imminent input and remains equivalent through expiry', () => {
  const failures = [
    ['function.missing', lambda(['n'], ({ n }) => invoke('missing', n))],
    ['function.arity', lambda(['n'], () => invoke('other'))],
    ['function.cycle', lambda(['n'], ({ n }) => invoke('scale', n))],
    ['function.result', lambda(['n'], ({ n }) => emit('extra', n))],
    ['live.incompatible', lambda(['n'], () => 123)],
    ['live.incompatible', lambda(['m'], ({ m }) => multiply(m, 2))],
    ['math.nonFinite', lambda(['n'], ({ n }) => multiply(n, Number.MAX_VALUE))],
  ] as const
  for (const [code, invalid] of failures) {
    const attempted = start(),
      reference = start()
    const { s, outputs } = attempted
    const saved = s.snapshot()
    const notifications: number[] = []
    const stop = s.subscribe(power, (value) => notifications.push(value))
    const failure = s.edit(replaceFunction('scale', invalid))
    assert.ok(!failure.ok)
    assert.equal(failure.error.code, code)
    assert.deepEqual(s.snapshot(), saved)
    assert.deepEqual(notifications, [])
    assert.deepEqual(outputs, reference.outputs)
    for (const tick of [500001, 1_000_000, 2_100_000, 5_000_000]) {
      s.advanceToTick(tick)
      reference.s.advanceToTick(tick)
      assert.deepEqual(s.snapshot(), reference.s.snapshot())
      assert.deepEqual(outputs, reference.outputs)
    }
    assert.deepEqual(notifications, [170, 160])
    stop()
    s.dispose()
    reference.s.dispose()
  }
})

test('A processor-backed simulation refuses a rebind without invoking new host code', () => {
  const log = records('Log', 1, z.strictObject({}))
  const bound = compileGame(game(functions({ scale: twice }), pilot, log.declare({})), {
    processors: [log],
  })
  const active = bound.create({ seed: 71, inputs: [cue(seconds(0.5), 'hit', 10)] })
  const before = active.snapshot()
  const denied = active.edit(replaceFunction('scale', triple))
  assert.ok(!denied.ok)
  assert.deepEqual([denied.error.code, denied.error.path], ['live.incompatible', ['processors']])
  assert.deepEqual(active.snapshot(), before)
  active.advanceTo(0.5)
  assert.equal(active.read(hp), 80)
  active.dispose()
})
