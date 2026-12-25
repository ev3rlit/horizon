import test from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { parse, stringify } from 'yaml'
import {
  compileGame,
  compileGameResult,
  restoreGame,
  game,
  entity,
  when,
  event,
  emit,
  type ProcessorNotice,
} from '../../packages/engine/src/composition/index.js'
import { AbilityRuntime, gameplay, type Result } from '../../packages/engine/src/gameplay/index.js'
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const ok = <T>(r: Result<T>): T => {
  if (r.status !== 'Succeeded') assert.fail(JSON.stringify(r))
  return r.value
}
const stats = {
  schemaVersion: 1,
  kind: 'AttributeSet',
  id: 'Stats',
  data: {
    attributes: [
      { id: 'Health', base: 100, min: 0 },
      { id: 'Mana', base: 15, min: 0 },
      { id: 'Attack', base: 6, min: 0 },
    ],
  },
}
const initial = (id: string) => ({ id, attributes: ['Stats'] })
const burn = {
  schemaVersion: 1,
  kind: 'Effect',
  id: 'Burn',
  data: {
    durationType: 'Duration',
    duration: { kind: 'Scalar', value: 5 },
    period: { kind: 'Scalar', value: 1 },
    stacking: { grouping: 'ByTarget', maxStacks: 3 },
    grantedTags: ['State.Burning'],
    cue: 'Flame.Glow',
    modifiers: [{ attribute: 'Health', operation: 'Add', magnitude: { kind: 'Scalar', value: -2 } }],
  },
}
const lottery = {
  schemaVersion: 1,
  kind: 'Effect',
  id: 'Chance',
  data: { durationType: 'Instant', applicationChance: 0.5 },
}
const module = AbilityRuntime.processor()
const options = { processors: [module] }
const simple = gameplay({
  definitions: [stats, burn, lottery],
  actors: [initial('Mage'), initial('Enemy')],
  random: 'simulation',
})
const serial = (x: unknown) => JSON.parse(JSON.stringify(x))
test('identical TS, JSON and YAML share stacks, time, cues, seeded rolls and notice order across a cold restore', () => {
  const finals = []
  for (const source of [simple, clone(simple), parse(stringify(simple))]) {
    const plan = compileGame(source, options)
    const before: ProcessorNotice[] = [],
      after: ProcessorNotice[] = []
    const run = plan.create({ seed: 519, onNotice: (n) => before.push(n) })
    const api = run.processor(module),
      a = api.actor('Enemy')
    ok(a.apply('Chance'))
    for (let i = 0; i < 3; i++) ok(a.apply('Burn', { source: api.actor('Mage') }))
    run.advanceToTick(2_000_000)
    assert.equal(a.read('Health'), 88)
    const saved = clone(run.snapshot())
    const other = restoreGame(saved, { onNotice: (n) => after.push(n) }, options)
    const b = other.processor(module).actor('Enemy')
    assert.deepEqual(a.snapshot(), b.snapshot())
    assert.equal(after.length, 0)
    const signals: string[] = []
    const binding = ok(b.cues.subscribeWithSnapshot((s) => signals.push(s.kind)))
    assert.deepEqual(
      binding.snapshot.map((s) => s.kind),
      ['WhileActive'],
    )
    ok(binding.resume())
    before.length = 0
    run.advanceTo(5)
    other.advanceTo(5)
    assert.deepEqual(signals, ['Executed', 'Executed', 'Executed', 'Removed'])
    assert.equal(b.read('Health'), 70)
    assert.deepEqual(serial(after), serial(before))
    assert.deepEqual(
      after.map((n) => n.name).filter((n) => n === 'Executed' || n === 'EffectRemoved'),
      ['Executed', 'Executed', 'Executed', 'EffectRemoved'],
    )
    assert.deepEqual(a.snapshot(), b.snapshot())
    assert.equal(a.apply('Chance').status, b.apply('Chance').status)
    assert.equal(api.randomCursor, other.processor(module).randomCursor)
    finals.push(clone(other.snapshot()))
    binding.unsubscribe()
    other.dispose()
    run.dispose()
    assert.equal(api.resources().owners, 0)
  }
  assert.deepEqual(finals[0], finals[1])
  assert.deepEqual(finals[0], finals[2])
})
test('ended receipts rebind to the actual stack token, never to an equal looking grant in another branch', () => {
  const f = JSON.parse(readFileSync(new URL('fixtures/cast-refund.json', import.meta.url), 'utf8'))
  const registrations = AbilityRuntime.processor({ 'fixture.wait': () => {} })
  const plan = compileGame(
    gameplay({
      definitions: [stats, ...f.definitions],
      actors: [initial('Hero')],
      profiles: f.profiles,
    }),
    { processors: [registrations] },
  )
  const run = plan.create()
  const a = run.processor(registrations).actor('Hero')
  const grant = ok(a.grant('Fire'))
  const cast = ok(a.tryActivate(grant))
  ok(a.commit(cast, 'Pay'))
  ok(a.end(cast))
  ok(a.apply('Lock'))
  const save = clone(run.snapshot())
  const restored = plan.restore(save)
  const b = restored.processor(registrations).actor('Hero')
  assert.equal(b.getReceipt(cast, 'Pay').status, 'Rejected')
  const owned = ok(b.receiptHandle(cast.id, 'Pay'))
  assert.deepEqual(ok(b.getReceipt(owned, 'Pay')), ok(a.getReceipt(cast, 'Pay')))
  assert.equal(b.read('Mana'), 5)
  ok(b.compensate(owned, 'Pay', 'Refund'))
  assert.equal(b.read('Mana'), 15)
  assert.equal(ok(b.getTagCount('Cooldown.Fire')), 1)
  const next = plan.restore(clone(restored.snapshot()))
  const c = next.processor(registrations).actor('Hero')
  ok(c.compensate(ok(c.receiptHandle(cast.id, 'Pay')), 'Pay', 'Refund'))
  assert.equal(c.read('Mana'), 15)
  next.advanceTo(2)
  assert.equal(ok(c.getTagCount('Cooldown.Fire')), 0)
  assert.equal(a.read('Mana'), 5)
  for (const sim of [run, restored, next]) sim.dispose()
})
test('live captures reconnect once, resume after a pause, and release all dependencies on source disposal', () => {
  const buff = {
    schemaVersion: 1,
    kind: 'Effect',
    id: 'Aura',
    data: {
      durationType: 'Infinite',
      modifiers: [
        {
          attribute: 'Health',
          operation: 'Add',
          capture: 'Live',
          magnitude: { kind: 'Attribute', from: 'Source', attribute: 'Attack' },
        },
      ],
    },
  }
  const p = compileGame(
    gameplay({ definitions: [stats, buff, burn], actors: [initial('A'), initial('B')] }),
    options,
  )
  const sim = p.create()
  const api = sim.processor(module),
    b = api.actor('B')
  ok(b.apply('Aura', { source: api.actor('A') }))
  ok(b.apply('Burn'))
  ok(b.setTimeScale(0.5))
  sim.advanceTo(2)
  ok(b.setPaused(true))
  const restored = p.restore(clone(sim.snapshot())),
    copy = restored.processor(module)
  restored.advanceTo(12)
  assert.equal(copy.actor('B').read('Health'), 104)
  ok(copy.actor('A').setBase('Attack', 13))
  assert.equal(copy.actor('B').read('Health'), 111)
  ok(copy.actor('A').dispose())
  assert.equal(copy.actor('B').read('Health'), 98)
  ok(copy.actor('B').setPaused(false))
  restored.advanceTo(20)
  assert.equal(copy.actor('B').read('Health'), 90)
  assert.equal(copy.resources().scheduled, 0)
  sim.dispose()
  restored.dispose()
})
test('a checkpoint with forged owner or deadline fails before replacing a live branch', () => {
  const run = compileGame(simple, options).create()
  const a = run.processor(module).actor('Enemy')
  ok(a.apply('Burn'))
  const save = serial(run.snapshot())
  const effect = save.processors[0].state.actors[1].effects[0]
  effect.handle.systemId = 90
  assert.equal(run.rollback(save).ok, false)
  effect.handle.systemId = 2
  effect.nextPeriod = 0
  assert.equal(run.rollback(save).ok, false)
  assert.equal(run.processor(module).actor('Enemy'), a)
  run.advanceTo(1)
  assert.equal(a.read('Health'), 98)
  ok(a.scheduleTask(1, () => {}))
  assert.equal(run.trySnapshot().ok, false)
  run.dispose()
})
test('committed IR output reaches the selected actor once and shutdown removes listeners', () => {
  const source = game(
    entity('Bell', when(event('ring'), emit('sound', 17))),
    gameplay({
      definitions: [stats],
      actors: [initial('Harbor')],
      inputs: [{ entity: 'Bell', output: 'sound', actor: 'Harbor', event: 'High.Tide' }],
    }),
  )
  assert.equal(compileGameResult(source).ok, false)
  const sim = compileGame(source, options).create()
  const api = sim.processor(module),
    actor = api.actor('Harbor')
  const heard: unknown[] = []
  ok(actor.events.subscribe('High', (e) => heard.push(e.payload)))
  sim.send('ring')
  assert.deepEqual(heard, [17])
  assert.equal(api.resources().subscriptions, 1)
  sim.dispose()
  assert.equal(api.resources().subscriptions, 0)
  assert.equal(actor.events.subscriptionCount, 0)
})
