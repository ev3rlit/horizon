import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  compileGame,
  compileGameResult,
  type ProcessorNotice,
} from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  gameplay,
  cast,
  abilitySet,
  attributeSet,
  contribution,
  effect,
  deriveAbility,
  inspectAbility,
  query,
  type GameplayContent,
  type CastStep,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'
const ok = <T>(r: Result<T>) => {
  if (r.status !== 'Succeeded' || r.notificationErrors.length) assert.fail(JSON.stringify(r))
  return r.value
}
const serial = (x: unknown) => JSON.parse(JSON.stringify(x))
const module = AbilityRuntime.processor()
const options = { processors: [module] }
const stats = attributeSet(
  'Stats',
  { id: 'Maximum', base: 200 },
  { id: 'Health', base: 200, min: 0, maximumAttribute: 'Maximum', maximumChange: 'KeepRatio' },
  { id: 'Mana', base: 30, min: 0 },
  { id: 'Power', base: 8 },
)
const actors = [
  { id: 'Mage', attributes: ['Stats'] },
  { id: 'Rook', attributes: ['Stats'] },
]
const delay = (seconds: number): CastStep => ({
  op: 'wait',
  until: { mode: 'all', conditions: [{ kind: 'delay', seconds }] },
})
const hit = contribution('FireHit', 'Health', -50, { assetTags: ['Magic.Fire'], cue: 'Hit.Fire' })
const burning = contribution('Burning', 'Health', -3, {
  assetTags: ['Magic.Fire'],
  duration: 5,
  period: 1,
  grantedTags: ['State.Burning'],
  stacking: { grouping: 'BySource', maxStacks: 3 },
  cue: 'Fire.Glow',
})
const spell = cast(
  'Fireball',
  { costs: [{ attribute: 'Mana', amount: 10 }], cooldown: 'Lock' },
  { op: 'commit', key: 'Release' },
  { op: 'cue', tag: 'Raise' },
  delay(0.3),
  { op: 'apply', effect: 'FireHit', to: 'target' },
  ...Array.from({ length: 3 }, () => ({
    op: 'apply' as const,
    effect: 'Burning',
    to: 'target' as const,
  })),
)
const lock = effect('Lock', { duration: 3, grantedTags: ['Cooldown.Fire'] })
const base: GameplayContent = {
  definitions: [
    stats,
    hit,
    burning,
    spell,
    lock,
    effect('Ward', { durationType: 'Infinite', immunity: query({ op: 'Any', tags: ['Magic'] }) }),
    effect('Cleanse', { removeEffectsQuery: query({ op: 'Any', tags: ['Magic'] }) }),
  ],
  actors,
  random: 'simulation',
}
test('mage pays once and restores both projectile flight and three burning stacks after two pulses', () => {
  for (const data of [base, serial(base), parse(stringify(base))]) {
    const p = compileGame(gameplay(data), options),
      past: ProcessorNotice[] = [],
      future: ProcessorNotice[] = []
    const run = p.create({ seed: 48, onNotice: (n) => past.push(n) })
    const api = run.processor(module),
      mage = api.actor('Mage'),
      enemy = api.actor('Rook')
    const grant = ok(mage.grant('Fireball'))
    assert.equal(mage.tryActivate(grant).status, 'Rejected')
    assert.equal(mage.read('Mana'), 30)
    ok(mage.tryActivate(grant, enemy))
    assert.equal(mage.read('Mana'), 20)
    assert.equal(enemy.read('Health'), 200)
    assert.equal(mage.tryActivate(grant, enemy).status, 'Rejected')
    run.advanceTo(0.2)
    const saved = serial(run.snapshot())
    const restored = p.restore(saved, { onNotice: (n) => future.push(n) })
    assert.equal(future.length, 0)
    assert.deepEqual(serial(restored.snapshot()), saved)
    past.length = 0
    for (const sim of [run, restored]) {
      sim.advanceTo(0.3)
      const other = sim.processor(module).actor('Rook')
      assert.equal(other.read('Health'), 150)
      assert.equal(other.snapshot().effects[0].stackCount, 3)
      sim.advanceTo(2.3)
      assert.equal(other.read('Health'), 132)
    }
    assert.deepEqual(serial(future), serial(past))
    assert.deepEqual(serial(run.snapshot()), serial(restored.snapshot()))
    restored.dispose()
    past.length = future.length = 0
    const third = p.restore(serial(run.snapshot()), { onNotice: (n) => future.push(n) })
    for (const sim of [run, third]) {
      const runtime = sim.processor(module),
        other = runtime.actor('Rook')
      sim.advanceTo(5.3)
      assert.equal(runtime.actor('Mage').read('Mana'), 20)
      assert.equal(other.read('Health'), 105)
      assert.equal(runtime.resources().scheduled, 0)
      ok(other.apply('Burning'))
      ok(other.apply('Cleanse'))
      assert.equal(runtime.resources().scheduled, 0)
      ok(other.apply('Ward'))
      assert.equal(other.apply('Burning').status, 'Rejected')
      sim.advanceTo(8)
      assert.equal(other.read('Health'), 105)
    }
    assert.deepEqual(serial(past), serial(future))
    assert.deepEqual(serial(run.snapshot()), serial(third.snapshot()))
    run.dispose()
    third.dispose()
  }
})
test('a derived spell edits only named operands, preserves the original and records its lineage', () => {
  const path = ['implementation', 'parameters', 'steps']
  const stronger = deriveAbility(base, { kind: 'Effect', id: 'FireHit' }, 'HeavyHit', {
    op: 'replace',
    path: ['modifiers', 0, 'magnitude', 'value'],
    value: -75,
  })
  const longer = deriveAbility(stronger, { kind: 'Effect', id: 'Burning' }, 'LongBurn', {
    op: 'replace',
    path: ['duration', 'value'],
    value: 7,
  })
  const empowered = deriveAbility(
    longer,
    { kind: 'Ability' },
    'Empowered',
    { op: 'replace', path: [...path, 3, 'effect'], value: 'HeavyHit' },
    ...[4, 5, 6].map((i) => ({
      op: 'replace' as const,
      path: [...path, i, 'effect'],
      value: 'LongBurn',
    })),
  )
  const final = deriveAbility(
    empowered,
    { kind: 'Ability', id: 'Empowered' },
    'Gift',
    { op: 'remove', path: [...path, 1] },
    { op: 'add', path: ['requirements'], value: query({ op: 'None', tags: ['Frozen'] }) },
    { op: 'replace', path: [...path, 2, 'to'], value: 'owner' },
  )
  const game = gameplay(final)
  const description = inspectAbility(game, { kind: 'Ability', id: 'Gift' })
  assert.equal(description.root, 'Fireball')
  assert.equal(description.ancestors.length, 2)
  assert.deepEqual(inspectAbility(base, { kind: 'Ability' }).definition, spell)
  assert.throws(() => deriveAbility(final, { kind: 'Effect' }, 'Other'), /AmbiguousDefinition/)
  assert.throws(
    () =>
      deriveAbility(final, { kind: 'Ability', id: 'Gift' }, 'Other', {
        op: 'add',
        path: ['__proto__'],
        value: true,
      }),
    /InvalidEdit/,
  )
  for (const [id, health, life] of [
    ['Fireball', 150, 5],
    ['Empowered', 125, 7],
    ['Gift', 200, 7],
  ] as const) {
    const sim = compileGame(game, options).create(),
      api = sim.processor(module),
      mage = api.actor('Mage'),
      other = api.actor('Rook')
    ok(mage.tryActivate(ok(mage.grant(id)), other))
    sim.advanceTo(0.3)
    assert.equal(other.read('Health'), health)
    assert.equal(mage.read('Health'), id === 'Gift' ? 125 : 200)
    assert.equal(other.snapshot().effects[0].remaining, life)
    assert.equal(mage.snapshot().effects[0].duration, 3)
    sim.advanceTo(1.3)
    assert.equal(other.read('Health'), health - 9)
    sim.dispose()
  }
})
test('equipment sources keep independent health, power and passive grants after replacement and cold restore', () => {
  const sword = abilitySet('Sword', {
    abilities: [{ definition: 'Wield' }],
    effects: [{ definition: 'Vigor' }, { definition: 'Edge' }],
  })
  const p = compileGame(
    gameplay({
      actors,
      definitions: [
        stats,
        sword,
        cast(
          'Wield',
          { triggers: [{ kind: 'OnGranted' }], ownedTags: ['Armed'] },
          { op: 'wait', until: { mode: 'all', conditions: [{ kind: 'event', tag: 'Sheathe' }] } },
        ),
        contribution('Vigor', 'Maximum', 25, { durationType: 'Infinite' }),
        contribution('Edge', 'Power', 4, { durationType: 'Infinite' }),
      ],
    }),
    options,
  )
  const sim = p.create(),
    mage = sim.processor(module).actor('Mage')
  ok(mage.applySet('Sword', { sourceObject: 'Left' }))
  ok(mage.applySet('Sword', { sourceObject: 'Right' }))
  assert.equal(mage.read('Maximum'), 250)
  assert.equal(mage.read('Health'), 250)
  assert.equal(mage.read('Power'), 16)
  assert.equal(ok(mage.getTagCount('Armed')), 2)
  const copy = p.restore(serial(sim.snapshot())),
    a = copy.processor(module).actor('Mage')
  ok(a.removeSet(a.snapshot().sets[0].handle))
  assert.equal(a.read('Power'), 12)
  assert.equal(a.snapshot().abilities[0].sourceObject, 'Right')
  assert.equal(ok(a.getTagCount('Armed')), 1)
  ok(a.applySet('Sword', { sourceObject: 'Spare' }))
  for (const ref of a.snapshot().sets) ok(a.removeSet(ref.handle))
  assert.equal(a.read('Health'), 200)
  assert.equal(a.read('Power'), 8)
  assert.equal(a.resourcesInUse().subscriptions, 0)
  assert.equal(a.resourcesInUse().active, 0)
  sim.dispose()
  copy.dispose()
})
test('paths point into the authored cost or the exact program operand', () => {
  for (const [definition, field] of [
    [
      cast('Bad', { costs: [{ attribute: 'Mana', amount: -1 }] }, { op: 'commit', key: 'Buy' }),
      ['costs', 0, 'amount'],
    ],
    [
      cast('Lost', {}, { op: 'apply', effect: 'Unknown' }),
      ['implementation', 'parameters', 'steps', 0, 'effect'],
    ],
  ] as const) {
    const r = compileGameResult(gameplay({ definitions: [stats, definition] }), options)
    assert.equal(r.ok, false)
    if (!r.ok)
      assert.deepEqual(r.error.path, ['processors', 0, 'parameters', 'definitions', 1, 'data', ...field])
  }
})
test('channel: one debit per interval, exact-once interruption refund, exhaustion and same-clock races', () => {
  const channel = cast(
    'Channel',
    {
      costs: [{ attribute: 'Mana', amount: 10 }],
      compensation: {
        kind: 'CompensationPolicy',
        id: 'gas.restore-contributions',
        version: 1,
        parameters: {},
      },
    },
    ...['First', 'Second', 'Third', 'Last'].flatMap((key): CastStep[] => [
      { op: 'commit', key },
      {
        op: 'wait',
        until: {
          mode: 'any',
          conditions: [
            { kind: 'delay', seconds: 1 },
            { kind: 'event', tag: 'Hit' },
          ],
        },
        interrupt: [1],
        refund: key,
      },
      { op: 'apply', to: 'target', effect: 'Pulse' },
    ]),
  )
  const p = compileGame(
    gameplay({
      actors,
      definitions: [stats, channel, contribution('Pulse', 'Health', -6)],
      profiles: ['gas.bonus-then-base'],
    }),
    options,
  )
  for (const mode of ['hurt', 'empty', 'complete', 'lost'] as const) {
    const notices: ProcessorNotice[] = []
    const run = p.create(),
      a = run.processor(module).actor('Mage'),
      enemy = run.processor(module).actor('Rook')
    if (mode === 'complete') ok(a.setBase('Mana', 40))
    ok(a.tryActivate(ok(a.grant('Channel')), enemy))
    run.advanceTo(1)
    run.advanceTo(1.65)
    assert.equal(a.read('Mana'), mode === 'complete' ? 20 : 10)
    assert.equal(enemy.read('Health'), 194)
    const other = p.restore(serial(run.snapshot()), { onNotice: (n) => notices.push(n) })
    const b = other.processor(module).actor('Mage'),
      target = other.processor(module).actor('Rook')
    const active = b.snapshot().activations[0].handle
    if (mode === 'hurt') {
      ok(b.send({ tag: 'Hit.Physical' }))
      assert.equal(b.read('Mana'), 20)
      ok(b.compensate(active, 'Second', 'Interrupt'))
      ok(b.compensate(active, 'Second', 'Extra'))
      assert.equal(b.read('Mana'), 20)
    }
    if (mode === 'lost') ok(target.dispose())
    for (const t of [2, 3, 4]) other.advanceTo(t)
    ok(b.send({ tag: 'Hit' }))
    assert.equal(ok(b.cancel(active)).changed, false)
    assert.equal(notices.filter((n) => n.name === 'Ended').length, 1)
    assert.equal(b.resourcesInUse().scheduled, 0)
    assert.equal(b.resourcesInUse().active, 0)
    assert.equal(b.resourcesInUse().subscriptions, 0)
    assert.equal(b.read('Mana'), mode === 'lost' ? 10 : mode === 'hurt' ? 20 : 0)
    if (mode !== 'lost')
      assert.equal(target.read('Health'), mode === 'hurt' ? 194 : mode === 'empty' ? 182 : 176)
    run.dispose()
    other.dispose()
  }
})
test('a mill keeps its paid batch during a power cut; a latched input does not need to be pressed twice', () => {
  const stock = attributeSet(
    'Stock',
    { id: 'Logs', base: 5, min: 0 },
    { id: 'Paper', base: 0 },
    { id: 'Power', base: 1 },
  )
  const mill = cast(
    'MakePaper',
    { costs: [{ attribute: 'Logs', amount: 3 }], requirements: query({ op: 'None', tags: ['Broken'] }) },
    { op: 'commit', key: 'Load' },
    {
      op: 'wait',
      until: {
        mode: 'all',
        conditions: [
          { kind: 'input', tag: 'Latch', transition: 'Started' },
          { kind: 'delay', seconds: 4 },
          { kind: 'attribute', attribute: 'Power', comparison: 'AtOrAbove', threshold: 2 },
        ],
      },
    },
    { op: 'wait', until: { mode: 'any', conditions: [{ kind: 'tag', tag: 'Broken', present: false }] } },
    { op: 'apply', effect: 'Produce' },
    { op: 'cue', tag: 'Mill.Ready' },
  )
  const p = compileGame(
    gameplay({
      actors: [{ id: 'Mill', attributes: ['Stock'] }],
      definitions: [
        stock,
        mill,
        contribution('Produce', 'Paper', 2),
        contribution('WaterWheel', 'Power', 1, { durationType: 'Infinite' }),
      ],
    }),
    options,
  )
  const run = p.create(),
    a = run.processor(module).actor('Mill')
  ok(a.tryActivate(ok(a.grant('MakePaper'))))
  ok(a.pressInput('Latch'))
  ok(a.releaseInput('Latch'))
  run.advanceTo(1)
  ok(a.apply('WaterWheel'))
  ok(a.setTimeScale(a.read('Power')))
  run.advanceTo(2)
  ok(a.addTag('Broken'))
  ok(a.setPaused(true))
  run.advanceTo(5)
  const notices: ProcessorNotice[] = []
  const saved = serial(run.snapshot())
  assert.deepEqual(saved.processors[0].state.actors[0].waits[0].completed, [0, 2])
  const next = p.restore(saved, { onNotice: (n) => notices.push(n) })
  const b = next.processor(module).actor('Mill')
  assert.equal(b.read('Logs'), 2)
  assert.equal(b.read('Paper'), 0)
  ok(b.setPaused(false))
  next.advanceTo(5.5)
  assert.equal(b.read('Paper'), 0)
  const after = serial(next.snapshot())
  assert.equal(after.processors[0].state.actors[0].waits[0].cursor, 2)
  const repaired = p.restore(after, { onNotice: (n) => notices.push(n) })
  const c = repaired.processor(module).actor('Mill')
  const broken = ok(c.getTagHandles('Broken'))
  ok(c.removeTag(broken[0]))
  assert.equal(c.read('Paper'), 2)
  assert.equal(c.read('Logs'), 2)
  repaired.advanceTo(12)
  assert.equal(notices.filter((n) => n.name === 'Executed').length, 1)
  assert.equal(c.resourcesInUse().subscriptions, 0)
  assert.equal(c.resourcesInUse().scheduled, 0)
  assert.equal(c.tryActivate(c.snapshot().abilities[0].handle).status, 'Rejected')
  run.dispose()
  next.dispose()
  repaired.dispose()
})
test('external callbacks cannot hide behind a data wait or a forged cast state', () => {
  const source = gameplay({ actors, definitions: [stats, cast('Aim', {}, delay(1))] })
  const p = compileGame(source, options),
    sim = p.create()
  const a = sim.processor(module).actor('Mage')
  const handle = ok(a.tryActivate(ok(a.grant('Aim'))))
  ok(a.setAbilityState(handle, { continuation: true }))
  const corrupt = serial(sim.snapshot())
  corrupt.processors[0].state.actors[0].waits[0].timers[0].id = 500
  assert.equal(sim.rollback(corrupt).ok, false)
  const cancel = ok(a.scheduleTask(0.8, () => {}))
  assert.equal(sim.trySnapshot().ok, false)
  cancel()
  assert.equal(sim.trySnapshot().ok, true)
  ok(a.cancel(handle))
  sim.advanceTo(2)
  assert.equal(a.resourcesInUse().scheduled, 0)
  sim.dispose()
})
test('spatial preview and cancellation do not write; confirmation repeats the sweep, identity and cost checks', async () => {
  const { selectTargets, confirmTarget } = await import('../../packages/engine/src/gameplay/index.js')
  const p = compileGame(gameplay(base), options),
    run = p.create(),
    api = run.processor(module)
  const mage = api.actor('Mage'),
    enemy = api.actor('Rook'),
    grant = ok(mage.grant('Fireball'))
  const bodies = [
    { actor: enemy, side: 'B', radius: 0.5, center: [3, 0, 0] as const },
    { actor: mage, side: 'A', radius: 0.5, center: [0.2, 0, 0] as const },
  ]
  const aim = {
    origin: [0, 0, 0],
    destination: [6, 0, 0],
    radius: 0.25,
    side: 'A',
    relation: 'enemy',
    order: 'contact',
    alive: 'Health',
  } as const
  const before = serial(run.snapshot())
  const hits = selectTargets(api, bodies, aim)
  assert.equal(hits.length, 1)
  assert.deepEqual(hits[0].hit.point, [2.5, 0, 0])
  assert.equal(
    confirmTarget(api, mage, grant, enemy, bodies, { ...aim, destination: [0, 2, 0] }).status,
    'Rejected',
  )
  assert.deepEqual(serial(run.snapshot()), before)
  const restored = p.restore(before)
  assert.equal(
    confirmTarget(api, mage, grant, restored.processor(module).actor('Rook'), bodies, aim).status,
    'Rejected',
  )
  assert.equal(mage.read('Mana'), 30)
  ok(confirmTarget(api, mage, grant, hits[0].body.actor, bodies, aim))
  assert.equal(mage.read('Mana'), 20)
  ok(enemy.dispose())
  assert.equal(mage.resourcesInUse().active, 0)
  assert.equal(mage.resourcesInUse().scheduled, 1) // only the committed cooldown remains
  assert.equal(confirmTarget(api, mage, grant, enemy, bodies, aim).status, 'Rejected')
  const branch = p.restore(serial(run.snapshot()))
  branch.advanceTo(4)
  assert.equal(branch.processor(module).resources().scheduled, 0)
  run.dispose()
  restored.dispose()
  branch.dispose()
})
test('extension and core share wait validation, deadline tie ordering, no replay of entry code', () => {
  let entered = 0
  const custom = AbilityRuntime.processor({
    'studio.bell': {
      validate(p) {
        if (p.duration !== 1) throw Error('duration')
      },
      dependencies: () => ({ reads: ['clock'], writes: [], emits: ['Bell'] }),
      execute(c) {
        entered++
        ok(c.suspend(3))
      },
      continuation: {
        gate: (_p, cursor) => {
          assert.equal(cursor, 3)
          return {
            mode: 'any',
            conditions: [
              { kind: 'delay', seconds: 1 },
              { kind: 'delay', seconds: 1 },
            ],
          }
        },
        resume(c, cursor, winner) {
          assert.equal(cursor, 3)
          assert.equal(winner, 0)
          ok(c.emitCue('Bell'))
          ok(c.end())
        },
      },
    },
  })
  const data = gameplay({
    actors,
    definitions: [
      stats,
      {
        kind: 'Ability',
        id: 'Chime',
        schemaVersion: 1,
        data: {
          implementation: {
            kind: 'Ability',
            id: 'studio.bell',
            version: 1,
            parameters: { duration: 1 },
          },
        },
      },
    ],
  })
  const absent = compileGameResult(data, options)
  assert.equal(absent.ok, false)
  const plan = compileGame(data, { processors: [custom] })
  assert.ok(plan.processors[0].emits.includes('Bell'))
  const run = plan.create(),
    a = run.processor(custom).actor('Rook')
  ok(a.tryActivate(ok(a.grant('Chime'))))
  run.advanceTo(0.75)
  const saved = serial(run.snapshot())
  const copy = plan.restore(saved)
  assert.equal(entered, 1)
  for (const sim of [run, copy]) {
    const bell = sim.processor(custom).actor('Rook')
    const sounds: string[] = []
    ok(ok(bell.cues.subscribeWithSnapshot((signal) => sounds.push(signal.cueTag))).resume())
    sim.advanceTo(1)
    assert.deepEqual(sounds, ['Bell'])
    assert.equal(bell.resourcesInUse().scheduled, 0)
    assert.equal(bell.resourcesInUse().active, 0)
  }
  assert.deepEqual(serial(run.snapshot()), serial(copy.snapshot()))
  run.dispose()
  copy.dispose()
})

test('presentation reads see parent tags and current grants without consuming command IDs', () => {
  const plan = compileGame(gameplay(base), options)
  const run = plan.create({ seed: 21 })
  const mage = run.processor(module).actor('Mage')
  const handle = ok(mage.grant('Fireball'))
  ok(mage.apply('Burning'))
  ok(mage.addTag('State.Visible'))
  const before = serial(run.snapshot())
  for (let frame = 0; frame < 120; frame++) {
    assert.equal(mage.readTagCount('State'), 2)
    assert.equal(mage.readTagCount('State.Burning'), 1)
    assert.equal(mage.readTagCount('State.Hidden'), 0)
    assert.equal(mage.readGrants({ definition: 'Fireball' })[0], handle)
    assert.deepEqual(mage.readGrants({ tag: 'Fireball' }), [handle])
  }
  assert.throws(() => mage.readTagCount('...'))
  assert.deepEqual(serial(run.snapshot()), before)
  const fork = plan.restore(before)
  const copy = fork.processor(module).actor('Mage')
  assert.notEqual(copy.readGrants()[0], handle)
  assert.equal(copy.readTagCount('State.Burning'), 1)
  assert.deepEqual(serial(fork.snapshot()), before)
  run.advanceTo(5)
  fork.advanceTo(5)
  assert.equal(mage.readTagCount('State'), 1)
  assert.equal(mage.readTagCount('State.Burning'), 0)
  assert.deepEqual(serial(run.snapshot()), serial(fork.snapshot()))
  ok(mage.revoke(handle))
  assert.equal(mage.readGrants().length, 0)
  run.dispose()
  assert.throws(() => mage.readTagCount('State'))
  assert.throws(() => mage.readGrants())
  fork.dispose()
})
