import {
  module as harborRules,
  derive,
  preview,
  harbor,
  rules,
  compileHarbor,
  Return,
  plan,
  options,
  book,
  program,
} from './game'
import { compileGame, rows } from 'everlight-engine/composition'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spells as s } from 'everlight-engine/gameplay'
import { credit, every, insertStage, lt } from '@everlight/compose'

test('replacing only a grant changes both quote and acceptance without spending a command on preview', () => {
  const lock = s.effect('ShortRest', s.duration(s.seconds(2)), s.grantTag('Cooldown.Short'))
  const cheap = s.ability(
    'Ring.Cheap',
    s.commit('Sound', s.pay(s.cost('Echo', 1)), { cooldown: lock }),
    s.apply(s.target(), Return),
  )
  const changed = s.install({ ...rules, scheduling: 'sample' }, cheap)
  const compiled = compileHarbor({
    ...changed,
    actors: changed.actors!.map((actor) => ({
      ...actor,
      grants: actor.grants?.map((key) => (key === 'Ring' ? cheap.id : key)) ?? [],
    })),
  })
  const h = harbor(undefined, 73, compiled)
  try {
    h.start()
    h.tick()
    h.light.setBase('Echo', 1)
    const order = { op: 'ring', lane: 'north' } as const
    const before = h.run.snapshot()
    assert.deepEqual(h.quote(order), { command: order, price: 1, reason: undefined })
    assert.deepEqual(h.run.snapshot(), before)
    assert.ok(h.order(order))
    assert.equal(h.light.read('Echo'), 0)
    assert.equal(Math.round(h.cooldown() * 1e6), 2_000_000)
    assert.equal(h.quote(order).reason, '종소리 1개가 필요해요')
    h.light.setBase('Echo', 1)
    assert.equal(h.quote(order).reason, '종이 아직 울리고 있어요')
    assert.ok(!h.order(order))
  } finally {
    h.run.dispose()
  }
})

test('serialized game runs without harbor.tick, including a single large advance across burning and gun deadlines', () => {
  const source = JSON.parse(JSON.stringify(plan.ir))
  const direct = compileGame(source, options).create({ seed: 73 })
  const world = direct.processor(book)
  const stepped = harbor()
  try {
    const order = { op: 'build', kind: 'fire', spot: 2 } as const
    assert.ok(world.command('order', order))
    assert.ok(stepped.order(order))
    assert.ok(world.command('start'))
    assert.ok(stepped.start())
    direct.advanceToTick(4_000_000)
    for (let i = 0; i < 80; i++) stepped.tick()
    assert.equal(world.state.sent, 5)
    assert.deepEqual(direct.snapshot(), stepped.run.snapshot())
    const ring = { op: 'ring', lane: 'north' } as const
    assert.ok(world.command('order', ring))
    assert.ok(stepped.order(ring))
    direct.advanceToTick(13_000_000)
    for (let i = 0; i < 180; i++) stepped.tick()
    assert.deepEqual(world.events, stepped.events)
    assert.ok(world.state.kills > 0)
    assert.deepEqual(direct.snapshot(), stepped.run.snapshot())
  } finally {
    direct.dispose()
    stepped.run.dispose()
  }
})

test('a derived movement stage can be replaced independently of grants, battles and the original plan', () => {
  const clock = program.clock!
  const variant = compileHarbor(rules, {
    ...program,
    clock: {
      ...clock,
      before: rows.replaceStage(clock.before, 'Movement', rows.emit('Still', rows.read('tick'))),
    },
  })
  for (const p of [plan, variant, plan]) {
    const run = p.create({ seed: 73 })
    try {
      const world = run.processor(book)
      world.command('start')
      run.advanceToTick(4000000)
      assert.equal(world.state.fleet.length, 5)
      assert.equal(world.state.fleet[0].d === 0, p === variant)
      assert.equal(world.events.length, p === variant ? 81 : 1)
    } finally {
      run.dispose()
    }
  }
})

test('loading v1 records retains full plan validation and never edits the original save', () => {
  const h = harbor()
  h.start()
  h.tick()
  const old = JSON.parse(JSON.stringify(h.run.snapshot()))
  const harborPart = old.game.processors.find((p: { id: string }) => p.id === 'Harbor')
  harborPart.parameters = harborPart.parameters.initial
  const untouched = structuredClone(old)
  const restored = harbor(old)
  assert.deepEqual(restored.run.snapshot(), h.run.snapshot())
  assert.deepEqual(old, untouched)
  restored.run.dispose()
  harborPart.parameters.kills = 12
  assert.throws(() => harbor(old))
  const tampered = JSON.parse(JSON.stringify(h.run.snapshot()))
  tampered.game.processors.find(
    (p: { id: string }) => p.id === 'Harbor',
  ).parameters.program.clock.after = []
  assert.throws(() => harbor(tampered))
  h.run.dispose()
})

test('a derived north tide restores one echo per second in predictions and resumed play only', () => {
  const tide = insertStage(
    harborRules,
    'after',
    'Movement',
    'TideGift',
    every(
      rows.read('tick'),
      1_000_000,
      rows.when(lt(rows.view('flow', 'north'), 0), [credit('Beacon', 'Echo', 1, 6)]),
    ),
  )
  const extra = derive(JSON.parse(JSON.stringify(tide)))
  for (const variant of [extra, plan]) {
    const h = harbor(undefined, 73, variant)
    try {
      h.start()
      h.tick()
      const order = { op: 'ring', lane: 'north' } as const
      const before = h.run.snapshot()
      const projection = preview(h, order, 40)
      assert.deepEqual(h.run.snapshot(), before)
      assert.equal(projection.echo, variant === extra ? 2 : 0)
      assert.ok(h.order(order))
      const resumed = harbor(JSON.parse(JSON.stringify(h.run.snapshot())), 73, variant)
      try {
        for (let i = 0; i < 40; i++) resumed.tick()
        assert.equal(resumed.light.read('Echo'), projection.echo)
      } finally {
        resumed.run.dispose()
      }
    } finally {
      h.run.dispose()
    }
  }
})

test('a bounty during a silver bonus survives a reload without making the bonus permanent', () => {
  const bonus = s.effect('Loan', s.duration(s.seconds(12)), s.change('Silver', 10))
  const variant = compileHarbor(s.install(rules, bonus))
  const h = harbor(undefined, 73, variant)
  try {
    assert.ok(h.order({ op: 'build', kind: 'bolt', spot: 2 }))
    assert.equal(h.light.apply('Loan').status, 'Succeeded')
    assert.equal(h.light.read('Silver'), 66)
    assert.ok(h.start())
    for (let i = 0; i < 240 && !h.state.kills; i++) h.tick()
    assert.equal(h.state.kills, 1)
    assert.equal(h.light.read('Silver'), 69)
    assert.equal(h.light.readBase('Silver'), 59)
    const resumed = harbor(JSON.parse(JSON.stringify(h.run.snapshot())), 73, variant)
    try {
      resumed.run.advanceToTick(12_050_000)
      assert.equal(resumed.light.read('Silver'), 56 + 3 * resumed.state.kills)
    } finally {
      resumed.run.dispose()
    }
  } finally {
    h.run.dispose()
  }
})
