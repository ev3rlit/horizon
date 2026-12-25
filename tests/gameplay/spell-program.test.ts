import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { compileGame, compileGameResult } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  effect,
  gameplay,
  inspectAbility,
  spells as s,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'

const ok = <T>(r: Result<T>) => {
  if (r.status !== 'Succeeded' || r.notificationErrors.length) assert.fail(JSON.stringify(r))
  return r.value
}
const mod = AbilityRuntime.processor()
const options = { processors: [mod] }
const serial = (value: unknown) => JSON.parse(JSON.stringify(value))
const onStop = s.onInterrupt(s.refund(s.currentPayment()))
const press = s.ability(
  'Press',
  s.name('제본'),
  s.whileCasting(s.grantTag('Busy')),
  s.repeat(
    2,
    s.transaction(
      s.pay(s.cost('Paper', 2)),
      s.race(s.after(s.seconds(1)), s.interrupt(s.onEvent('Stop'))),
      onStop,
      s.transaction(
        s.pay(s.cost('Ink', 3)),
        s.race(s.after(s.seconds(2)), s.interrupt(s.onEvent('Clog'))),
        onStop,
        s.change(s.self(), 'Books', 1),
      ),
    ),
  ),
  s.onComplete(s.cooldown(s.seconds(2))),
)
const base = {
  actors: [{ id: 'Mill', attributes: ['Stock'], grants: ['Press'] }],
  definitions: [
    attributeSet(
      'Stock',
      { id: 'Paper', base: 8, min: 0 },
      { id: 'Ink', base: 9, min: 0 },
      { id: 'Books', base: 0 },
    ),
  ],
}
test('a nested transaction resolves currentPayment lexically on every iteration', () => {
  const source = s.install(base, press)
  assert.deepEqual(source.profiles, ['gas.bonus-then-base'])
  const plan = compileGame(gameplay(source), options)
  const view = s.inspect(press)
  assert.deepEqual(
    view.instructions
      .filter((c) => c.step.op === 'wait')
      .map(({ cursor, step, iterations }) => [cursor, step.op === 'wait' && step.refund, iterations]),
    [
      [1, 'Payment.1', [0]],
      [3, 'Payment.2', [0]],
      [6, 'Payment.3', [1]],
      [8, 'Payment.4', [1]],
    ],
  )
  assert.deepEqual(view.instructions[8].path, ['steps', 0, 'steps', 0, 'steps', 1, 'steps', 0])
  assert.equal(view.effects.length, 2)
  assert.ok(Object.isFrozen(view.instructions[8].step))
  assert.deepEqual(
    inspectAbility(plan.ir, { kind: 'Ability', id: press.id }).definition,
    view.definition,
  )
  assert.equal(view.definition.data.displayName, '제본')
  const run = plan.create(),
    actor = run.processor(mod).actor('Mill')
  const read = (sim: typeof run) => {
    const a = sim.processor(mod).actor('Mill')
    return [
      a.read('Paper'),
      a.read('Ink'),
      a.read('Books'),
      a.readTagCount('Busy'),
      a.readTagCount('Cooldown.Press'),
    ]
  }
  ok(actor.tryActivate(actor.readGrants()[0]))
  assert.deepEqual(read(run), [6, 9, 0, 1, 0])
  run.advanceTo(1)
  run.advanceTo(3)
  assert.deepEqual(read(run), [4, 6, 1, 1, 0])
  const outer = plan.restore(serial(run.snapshot()))
  ok(outer.processor(mod).actor('Mill').send({ tag: 'Stop.Jammed' }))
  assert.deepEqual(read(outer), [6, 6, 1, 0, 0])
  run.advanceTo(4)
  assert.deepEqual(read(run), [4, 3, 1, 1, 0])
  const inner = plan.restore(serial(run.snapshot()))
  ok(inner.processor(mod).actor('Mill').send({ tag: 'Clog' }))
  assert.deepEqual(read(inner), [4, 6, 1, 0, 0])
  run.advanceTo(6)
  assert.deepEqual(read(run), [4, 3, 2, 0, 1])
  run.advanceTo(8)
  assert.deepEqual(read(run), [4, 3, 2, 0, 0])
  for (const sim of [inner, outer, run]) sim.dispose()
})
test('mixed parallel and race arms lower to the same linked program from TS, JSON and YAML', () => {
  const bonus = s.effect(
    'Payback',
    s.duration(s.seconds(2)),
    s.every(s.seconds(1), s.change('Ink', 1), s.change('Paper', 2)),
    s.grantTag('Restocking'),
  )
  const make = s.ability(
    'Press',
    s.parallel(
      s.sequence(s.after(s.milliseconds(500)), s.change(s.self(), 'Books', 1)),
      s.race(
        s.sequence(s.onEvent('Resume'), s.change(s.self(), 'Books', 10)),
        s.sequence(s.after(s.seconds(2)), s.change(s.self(), 'Books', 100)),
      ),
    ),
    s.onComplete(s.apply(s.self(), bonus)),
  )
  const canonical = s.library(make, bonus)
  assert.equal(canonical.definitions.length, 5)
  for (const input of [make, serial(make), parse(stringify(make))]) {
    const parsed = s.libraryResult(input)
    assert.ok(parsed.ok)
    assert.deepEqual(parsed.value, canonical)
    const plan = compileGame(gameplay(s.install(base, s.read(input))), options)
    const run = plan.create(),
      mill = run.processor(mod).actor('Mill')
    ok(mill.tryActivate(mill.readGrants()[0]))
    run.advanceTo(0.5)
    assert.equal(mill.read('Books'), 1)
    const copy = plan.restore(serial(run.snapshot()))
    const b = copy.processor(mod).actor('Mill')
    ok(b.send({ tag: 'Resume' }))
    assert.equal(b.read('Books'), 11)
    assert.equal(b.readTagCount('Restocking'), 1)
    copy.advanceTo(1.5)
    copy.advanceTo(2.5)
    assert.deepEqual([b.read('Books'), b.read('Ink'), b.read('Paper')], [11, 11, 12])
    assert.equal(b.readTagCount('Restocking'), 0)
    assert.equal(b.resourcesInUse().scheduled, 0)
    run.dispose()
    copy.dispose()
  }
})
test('an interrupt can end a multi-arm wait, including when a blocking tag was present at entry', () => {
  const make = s.ability(
    'Press',
    s.transaction(
      s.pay(s.cost('Ink', 1)),
      s.race(
        s.sequence(
          s.parallel(s.after(s.seconds(1)), s.onEvent('Print')),
          s.change(s.self(), 'Books', 4),
        ),
        s.interrupt(s.onTag('Stuck')),
      ),
      onStop,
    ),
    s.onComplete(s.change(s.self(), 'Paper', -1)),
  )
  const plan = compileGame(gameplay(s.install(base, make)), options)
  for (const early of [true, false]) {
    const run = plan.create(),
      a = run.processor(mod).actor('Mill')
    if (early) ok(a.addTag('Stuck'))
    ok(a.tryActivate(a.readGrants()[0]))
    if (!early) {
      ok(a.send({ tag: 'Print' }))
      assert.equal(a.read('Ink'), 8)
      ok(a.addTag('Stuck'))
    }
    run.advanceTo(4)
    assert.deepEqual([a.read('Books'), a.read('Ink'), a.read('Paper')], [0, 9, 8])
    assert.equal(a.resourcesInUse().active, 0)
    assert.equal(a.resourcesInUse().scheduled, 0)
    assert.equal(a.resourcesInUse().subscriptions, 0)
    run.dispose()
  }
})
test('compile diagnostics reject conflicting definitions, invalid timing and unbounded expansion before execution', () => {
  const expect = (code: string, ...inputs: unknown[]) => {
    const result = s.libraryResult(...inputs)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'spells.' + code)
    return result.error.path
  }
  const hit = s.damage(s.target(), 10)
  const fx = s.effect('Wet', s.duration(s.seconds(3)), s.grantTag('Wet'))
  assert.deepEqual(expect('EffectConflict', fx, s.effect('Wet', s.change('Paper', 1))), [1, 'id'])
  expect('DuplicateAbility', press, press)
  expect('MissingDuration', s.effect('Wait', s.every(s.seconds(3), s.damage(1))))
  expect(
    'MixedTiming',
    s.effect('Wait', s.duration(s.seconds(4)), s.every(s.seconds(3), s.damage(1)), s.damage(1)),
  )
  expect('DuplicateClause', s.effect('Bad', s.cue('One'), s.cue('Two')))
  expect('InvalidStacks', s.ability('Burst', s.apply(s.target(), fx, { stacks: 2 })))
  expect('DuplicateCooldown', s.ability('Double', s.repeat(2, s.cooldown(s.seconds(1)))))
  assert.deepEqual(
    expect('UnreachableRefund', s.ability('NoWait', s.transaction(s.pay(s.mana(3)), hit, onStop))),
    [0, 'steps', 0, 'onInterrupt'],
  )
  assert.deepEqual(
    expect('ProgramLimit', s.ability('TooBig', s.repeat(512, s.repeat(512, s.repeat(512, hit))))),
    [0, 'steps', 0, 'steps', 0, 'steps', 0, 'steps', 0],
  )
  assert.equal(s.inspect(s.ability('Limit', s.repeat(512, hit))).instructions.length, 512)
  const source = s.libraryResult({ ...press, steps: [{ kind: 'damage', amount: 1 }] })
  assert.ok(!source.ok)
  assert.deepEqual(source.error.path, [0, 'steps', 0, 'to'])
})

test('a host can explicitly retain sampled scheduling when installing a spell', () => {
  const recipe = s.ability('Press', s.repeat(3, s.after(s.seconds(1)), s.change(s.self(), 'Books', 1)))
  const host = compileGame(
    gameplay(s.install({ ...base, scheduling: 'sample' }, recipe)),
    options,
  ).create()
  const actor = host.processor(mod).actor('Mill')
  ok(actor.tryActivate(actor.readGrants()[0]))
  assert.equal(host.nextTick, null)
  host.advanceTo(3)
  assert.equal(actor.read('Books'), 1)
  host.advanceTo(4)
  host.advanceTo(5)
  assert.equal(actor.read('Books'), 3)
  host.dispose()
})

test('inline, forward, backward and external effect references all enforce the stack maximum', () => {
  const stack = s.effect(
    'Mark',
    s.duration(s.seconds(3)),
    s.stack({ by: s.source, maximum: 3 }),
    s.change('Books', 1),
  )
  const request = (ref: s.Effect | string, n: number) =>
    s.ability('Press', s.apply(s.self(), ref, { stacks: n }))
  for (const input of [
    [request(stack, 4)],
    [request(stack.id, 4), stack],
    [stack, request(stack.id, 4)],
  ]) {
    const out = s.libraryResult(...input)
    assert.ok(!out.ok)
    assert.equal(out.error.code, 'spells.InvalidStacks')
    assert.deepEqual(out.error.path.slice(-3), ['steps', 0, 'stacks'])
  }
  const external = effect('Mark', { duration: 3, stacking: { grouping: 'BySource', maxStacks: 3 } })
  const bad = compileGameResult(
    gameplay(s.install({ ...base, definitions: [...base.definitions, external] }, request(stack.id, 4))),
    options,
  )
  assert.ok(!bad.ok)
  assert.equal(bad.error.code, 'gameplay.InvalidStacks')
  assert.deepEqual(bad.error.path.slice(-3), ['steps', 0, 'stacks'])
  const blowup = s.libraryResult(
    s.ability('Long', s.repeat(171, s.apply(s.self(), stack, { stacks: 3 }))),
  )
  assert.ok(!blowup.ok)
  assert.equal(blowup.error.code, 'spells.ProgramLimit')
  const raw = cast(
    'Big',
    {},
    ...Array.from({ length: 171 }, () => ({ op: 'apply' as const, effect: 'Mark', stacks: 3 })),
  )
  const limit = compileGameResult(
    gameplay({ definitions: [...base.definitions, external, raw] }),
    options,
  )
  assert.ok(!limit.ok)
  assert.equal(limit.error.code, 'gameplay.ProgramLimit')
  const copied = s.install(base, request('Mark', 3), stack)
  const sim = compileGame(gameplay(copied), options).create()
  const mill = sim.processor(mod).actor('Mill')
  ok(mill.tryActivate(mill.readGrants()[0]))
  assert.equal(mill.read('Books'), 3)
  sim.advanceTo(3)
  assert.equal(mill.read('Books'), 0)
  sim.dispose()
})
