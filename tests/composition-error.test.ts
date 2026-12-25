import test from 'node:test'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { declarationReader } from '../packages/engine/src/authoring'
import {
  ok,
  err,
  map,
  flatMap,
  pipe,
  issue,
  errorSchema,
  resultSchema,
  matchError,
  asIssue,
  compileGame,
  compileGameResult,
  compose,
  component,
  game,
  entity,
  rule,
  when,
  event,
  sequence,
  increment,
  emit,
  set,
  divide,
  payload,
  ref,
  seconds,
  cue,
  atLeast,
  below,
  ensure,
  reject,
  fail,
  atomic,
  recover,
  onError,
  guard,
  derive,
  multiply,
  chance,
  P,
  boost,
  wait,
  after,
  parallel,
  at,
  type Effect,
  type Output,
  type Trace,
  type Result,
} from '../packages/engine/src/composition'

test('Result composition preserves data, translation-independent codes and short circuiting', () => {
  const success = pipe(
    ok(3),
    map((n: number) => n * 2),
    flatMap((n: number) => ok(n + 1)),
  )
  assert.deepEqual(success, { ok: true, value: 7 })
  const cause = issue('terrain.missing', { phase: 'effect', context: { asset: 'Rime' } })
  const failure: Result<number> = err(
    issue('world.load', { cause, phase: 'effect', path: ['worlds', 1], message: '로드 실패' }),
  )
  const stopped = pipe(
    failure,
    map((_n: number) => assert.fail()),
    flatMap(() => assert.fail()),
  )
  assert.equal(stopped, failure)
  if (stopped.ok) throw Error('expected failure')
  const copy = JSON.parse(JSON.stringify(stopped))
  copy.error.message = 'load failed'
  assert.ok(matchError(copy.error, { kind: 'failure', code: 'world.load' }))
  assert.ok(!matchError(copy.error, { kind: 'rejection', code: 'world.load' }))
  assert.deepEqual(resultSchema(errorSchema).parse(copy).ok, false)
  assert.ok(Object.isFrozen(stopped.error.cause?.context))
  assert.throws(() => issue('unsafe', { context: { x: () => 0 } as never }))
  assert.throws(() => issue('unsafe', { context: { x: Infinity } }))
  const cycle: any = { ...cause }
  cycle.cause = cycle
  assert.throws(() => err(cycle))
  assert.ok(!JSON.stringify(asIssue(new Error('device gone'))).includes('stack'))
})

const cast = sequence(increment('mana', -3), emit('sound'), set('damage', divide(10, payload())))
const make = (...effects: Effect[]) =>
  game(
    entity(
      'Player',
      component('mana', 10),
      component('damage', 0),
      rule('cast', when(event('cast'), effects)),
    ),
  )
const mana = ref('Player', 'mana')
const damage = ref('Player', 'damage')
for (const [label, effect, input, spent, harm] of [
  ['ordinary', cast, 0, 3, 0],
  ['rolled back', atomic(cast), 0, 0, 0],
  ['committed', atomic(cast), 2, 3, 5],
] as const)
  test(
    label + ' cast has the same state, notifications, trace, errors and outputs in TS, YAML and replay',
    () => {
      const gameSpec = make(effect)
      const reader = declarationReader(compileGame)
      const cases = [
        compileGame(gameSpec),
        reader.yaml(stringify(gameSpec)),
        reader.json(JSON.stringify(gameSpec)),
      ]
      const copies = cases.map((plan, i) => {
        const outputs: Output[] = [],
          changed: number[] = [],
          traces: Trace[] = []
        const sim = plan.create({
          inputs: i ? [cue(seconds(1), 'cast', input)] : [],
          onEmit: (o) => outputs.push(o),
          onChange: (t) => traces.push(t),
        })
        sim.subscribe(mana, (v) => changed.push(v))
        if (!i) sim.advanceTo(1)
        const outcome = i ? sim.tryAdvanceTo(1) : sim.trySend('cast', input)
        assert.equal(outcome.ok, Boolean(input))
        if (!outcome.ok) {
          assert.equal(outcome.error.code, 'math.divideByZero')
          assert.deepEqual(outcome.error.path, [
            'entities',
            0,
            'rules',
            0,
            'effects',
            0,
            ...(effect.kind === 'atomic' ? ['effects', 0] : []),
            'effects',
            2,
            'value',
          ])
          assert.equal(outcome.error.phase, 'runtime')
          assert.equal(outcome.error.context.rule, 'Player#cast')
        }
        assert.deepEqual([sim.read(mana), sim.read(damage)], [10 - spent, harm])
        assert.deepEqual(changed, spent ? [7] : [])
        assert.deepEqual(
          outputs.map((o) => o.name),
          spent ? ['sound'] : [],
        )
        if (!spent) assert.deepEqual(traces, [])
        const result = structuredClone({
          state: sim.inspect(),
          outputs,
          traces,
          error: outcome.ok ? null : outcome.error,
        })
        assert.equal(sim.trySend('cast', 2).ok, true)
        assert.equal(sim.read(mana), 7 - spent)
        assert.equal(outputs.length, spent ? 2 : 1)
        return result
      })
      assert.deepEqual(copies[0], copies[1])
      assert.deepEqual(copies[0], copies[2])
    },
  )

test('Compile-time errors, runtime failure, rejection and skipped guards keep separate meanings', () => {
  const invalid = compileGameResult(make(set('damage', divide(10, 0))))
  if (invalid.ok) assert.fail()
  assert.equal(invalid.error.phase, 'compile')
  assert.equal(invalid.error.code, 'math.divideByZero')
  const protectedCast = atomic(sequence(ensure(atLeast(ref('mana'), 3), 'combat.mana'), cast))
  const ability = recover(
    protectedCast,
    onError({ kind: 'rejection', code: 'combat.mana' }, emit('hint')),
  )
  const sim = compileGame(
    make(guard(below(1, 0), reject('wrong')), sequence(ability, emit('ready'))),
  ).create()
  assert.deepEqual(
    sim.send('cast', 2).map((o) => o.name),
    ['sound', 'ready'],
  )
  assert.equal(sim.trySend('cast', 0).ok, false)
  assert.equal(sim.read(mana), 7)
  sim.send('cast', 2)
  sim.send('cast', 2)
  assert.deepEqual(
    sim.send('cast', 2).map((o) => o.name),
    ['hint', 'ready'],
  )
  assert.equal(sim.read(mana), 1)
})

test('Nested handlers preserve each cause and only matched failures are handled', () => {
  const inner = recover(reject('bag.full'), onError('bag.full', fail('stash.full')))
  const plan = compileGame(make(recover(inner, onError('stash.full', fail('mail.full')))))
  const result = plan.create().trySend('cast')
  if (result.ok) assert.fail()
  assert.equal(result.error.code, 'mail.full')
  assert.equal(result.error.cause?.code, 'stash.full')
  assert.equal(result.error.cause?.cause?.code, 'bag.full')
  assert.deepEqual(errorSchema.parse(JSON.parse(JSON.stringify(result.error))), result.error)
  assert.deepEqual(result.error.path.slice(-4), ['handlers', 0, 'effects', 0])
  assert.equal(
    compileGame(
      make(recover(fail('bag.full'), onError({ code: 'bag.full', kind: 'rejection' }, emit('hint')))),
    )
      .create()
      .trySend('cast').ok,
    false,
  )
})

test('An atomic rollback restores derived values, edge latches, emitted events and nested savepoints', () => {
  const plan = compileGame(
    game(
      entity(
        'Player',
        component('mana', 10),
        component('damage', 0),
        derive('double', multiply(ref('mana'), 2)),
        when(below(ref('double'), 15), sequence(increment('damage', 4), emit('threshold'))),
        when(
          event('cast'),
          atomic(
            sequence(
              increment('mana', -3),
              atomic(increment('damage', 2)),
              set('damage', divide(20, payload())),
            ),
          ),
        ),
        when(
          event('partial'),
          atomic(
            sequence(
              increment('mana', -1),
              recover(
                atomic(sequence(set('damage', 999), fail('undo'))),
                onError('undo', emit('recovered', ref('damage'))),
              ),
            ),
          ),
        ),
      ),
    ),
  )
  const sim = plan.create()
  const before = sim.inspect()
  assert.equal(sim.trySend('cast', 0).ok, false)
  assert.deepEqual(sim.inspect(), before)
  assert.deepEqual(
    sim.send('partial').map((o) => o.value),
    [0],
  )
  assert.equal(sim.read(mana), 9)
  assert.deepEqual(
    sim.send('cast', 2).map((o) => o.name),
    ['threshold'],
  )
  assert.equal(sim.read(damage), 10)
})

test('Atomic validation walks guards, recovery branches, derived values, systems and indirect edge effects', () => {
  for (const op of [wait(seconds(1)), chance(P(1), emit('click')), boost('mana', 1, seconds(1))]) {
    const result = compileGameResult(
      make(atomic(recover(emit('test'), onError('blocked', guard(below(1, 2), op))))),
    )
    if (result.ok) assert.fail()
    assert.equal(result.error.code, 'atomic.unsupported')
    assert.deepEqual(result.error.path.slice(-4), ['effects', 0, 'effects', 0])
  }
  const indirect = compileGameResult(
    game(
      entity(
        'Player',
        component('mana', 10),
        derive('double', multiply(2, ref('mana'))),
        when(event('cast'), atomic(set('mana', 0))),
        when(below(ref('double'), 10), after(seconds(1), emit('late'))),
      ),
    ),
  )
  if (indirect.ok) assert.fail()
  assert.equal(indirect.error.code, 'atomic.unsupported')
  assert.deepEqual(indirect.error.path.slice(0, 4), ['entities', 0, 'rules', 1])
})

test('A delayed failure recovers with original payload, then the outer sequence resumes once', () => {
  const outputs: Output[] = []
  const sim = compileGame(
    make(
      sequence(
        recover(
          sequence(wait(seconds(1)), fail('door.locked')),
          onError('door.locked', sequence(emit('hint', payload()), wait(seconds(0.5)), emit('unlock'))),
        ),
        emit('next'),
      ),
    ),
  ).create({ onEmit: (o) => outputs.push(o) })
  sim.send('cast', 8)
  sim.advanceTo(2)
  assert.deepEqual(
    outputs.map((o) => [o.time, o.name, o.value]),
    [
      [1, 'hint', 8],
      [1.5, 'unlock', 1],
      [1.5, 'next', 1],
    ],
  )
})

test('A post-commit delivery failure is separate, serializable and never retries gameplay', () => {
  const outputs: string[] = []
  const sim = compileGame(make(atomic(cast))).create({
    onEmit: (o) => {
      outputs.push(o.name)
      throw new Error('unplugged')
    },
  })
  const outcome = sim.trySend('cast', 2)
  if (outcome.ok) assert.fail()
  assert.equal(outcome.error.phase, 'effect')
  assert.equal(outcome.error.code, 'delivery.failed')
  assert.equal(outcome.error.context.committed, true)
  assert.equal(sim.read(mana), 7)
  assert.deepEqual(outputs, ['sound'])
  assert.ok(!JSON.stringify(outcome).includes('stack'))
})

test('The graph includes reads, writes, emitted effects, failure paths and recovery branches', () => {
  const plan = compileGame(
    make(
      recover(
        atomic(ensure(below(ref('mana'), 7), 'combat.cooldown')),
        onError('combat.cooldown', compose(set('damage', 1), emit('hint'))),
      ),
    ),
  )
  const info = plan.graph.rules[0]
  assert.deepEqual(info.reads, ['Player.mana'])
  assert.deepEqual(info.writes, ['Player.damage'])
  assert.deepEqual(info.emits, ['hint'])
  assert.deepEqual(
    info.failures.map((f) => f.code),
    ['combat.cooldown'],
  )
  assert.equal(info.handlers[0].code, 'combat.cooldown')
  assert.deepEqual(info.handlers[0].path.slice(-2), ['handlers', 0])
})

test('A failed atomic timer can be resumed without re-running the failed action', () => {
  const sim = compileGame(
    game(
      entity(
        'Player',
        component('mana', 10),
        when(at(seconds(1)), atomic(sequence(increment('mana', -3), fail('frost')))),
        when(at(seconds(1)), parallel(increment('mana', 1), emit('chime'))),
      ),
    ),
  ).create()
  assert.equal(sim.tryAdvanceTo(1).ok, false)
  assert.equal(sim.read(mana), 10)
  assert.equal(sim.tryAdvanceTo(1).ok, true)
  assert.equal(sim.read(mana), 11)
})
