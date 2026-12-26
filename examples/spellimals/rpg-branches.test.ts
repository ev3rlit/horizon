import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { compilePersistence, memoryStore, persistence } from 'everlight-engine/persistence'
import type { Result } from 'everlight-engine/result'
import {
  campaign,
  availableQuests,
  questProgress,
  unlocked,
  objective,
  level,
  type Action,
  type QuestId,
  type Travel,
  type Encounter,
} from './campaign'
import { begin, applyCommand } from './campaign/commands'
import { legacyPlan, plan, state } from './campaign/rules'
import { validate } from './campaign/validate'
import { openEncounter, prepareSortie, restoreEncounter } from './encounters'
import { spotsFor } from './field/model'
import { springs } from './content/springs'
import type { HabitatId } from './habitats'

const trip = 'branch'
function value<T>(r: Result<T>) {
  assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.error))
  return r.value
}

async function journey(test: TestContext) {
  const store = memoryStore()
  let c = campaign(store)
  test.after(() => c.dispose())
  value(await c.create('A', 0, { trip, request: 'begin' }))
  const read = () => c.read()!
  const reload = async () => {
    const previous = read()
    c.dispose()
    c = campaign(store)
    assert.deepEqual(value(await c.load('A')), previous)
    return read()
  }
  let index = 0
  const next = () => 'action-' + ++index
  async function send(action: Action, spot?: string, expectedError?: string, request = next()) {
    const t = read()
    const target = spot ? spotsFor(t).find((s) => s.id === spot) : null
    if (spot) assert.ok(target, t.position.region + '/' + spot)
    const result = await c.dispatch({
      ...action,
      trip,
      request,
      position: target ? { region: t.position.region, x: target.x, z: target.z, facing: 0 } : undefined,
    })
    if (expectedError) {
      assert.equal(result.ok, false)
      assert.equal(result.error.code, expectedError)
      assert.equal(read(), t)
    } else value(result)
  }
  const move = (payload: HabitatId) =>
    send(
      { kind: 'travel', payload },
      payload === 'farm' || read().signs.includes(payload) ? undefined : 'exit',
    )
  const accept = (payload: QuestId, spot: string) => send({ kind: 'accept', payload }, spot)
  const focus = (payload: QuestId | null) => send({ kind: 'focus', payload })
  const inspect = (spot: string, choice?: string) =>
    send({ kind: 'solve', payload: { spot, choice } }, spot)
  const report = async (payload: QuestId) => {
    if (read().position.region !== 'farm') await move('farm')
    const xp = read().xp
    const action = { kind: 'report', payload } as const
    await send(action, 'sodam')
    assert.equal(read().xp, xp + 100)
    await send(action, 'sodam', 'report.duplicate')
  }
  const enter = async (encounter: Encounter) => {
    const request = next()
    const payload = prepareSortie(read(), encounter, read().lineup, request)
    await send({ kind: 'depart', payload }, encounter, undefined, request)
    return openEncounter(payload)
  }
  const win = async (encounter: Encounter) => {
    const fight = await enter(encounter)
    try {
      while (!fight.finished()) {
        if (!fight.cooldown()) fight.order('strike')
        if (!fight.tick()) break
      }
      const record = fight.record()
      assert.equal(record.end, 'won', encounter + ' ' + record.end)
      await send({ kind: 'finish', payload: record })
      assert.equal(read().step, 'after')
    } finally {
      fight.dispose()
    }
  }
  const offers = () => availableQuests(read()).map((q) => q.id)
  return { read, reload, send, move, focus, accept, inspect, report, enter, win, offers }
}

test('A v1 slot keeps its original revision and data until the first successful v2 command', async (t) => {
  const store = memoryStore()
  const old = legacyPlan().create()
  t.after(() => old.dispose())
  begin(old, { trip, request: 'new', keeper: '초록' }, 1)
  applyCommand(
    old,
    {
      trip,
      request: 'accept',
      kind: 'accept',
      payload: 'Q01',
      position: { region: 'farm', x: -7, z: 1, facing: 0 },
    },
    2,
  )
  applyCommand(
    old,
    {
      trip,
      request: 'clue',
      kind: 'inspect',
      payload: 'mud',
      position: { region: 'farm', x: 3, z: -3, facing: 0 },
    },
    3,
  )
  const direct = plan.tryRestore(old.snapshot())
  assert.equal(direct.ok, false)
  assert.equal(direct.error.code, 'snapshot.plan')
  const v1 = compilePersistence(persistence('SpellimalsRPG', 1), store)
  value(await v1.save('A', old))
  const original = value(await store.read('SpellimalsRPG/A'))!
  const c = campaign(store)
  t.after(() => c.dispose())
  const expected = { ...state(old), paused: [] }
  assert.deepEqual(value(await c.peek('A')), { revision: 1, travel: expected })
  assert.deepEqual(value(await c.load('A')), expected)
  assert.deepEqual(value(await store.read('SpellimalsRPG/A')), original)
  value(await c.dispatch({ trip, kind: 'focus', payload: null, request: 'pause' }))
  const current = value(await store.read('SpellimalsRPG/A'))!
  assert.equal(current.revision, 2)
  assert.equal(JSON.parse(current.text).gameVersion, 2)
  assert.deepEqual(value(await c.load('A')).paused, [
    { quest: 'Q01', step: 'ready', clues: ['mud'], puzzle: null },
  ])
})

test('Free practice and exploration precede any quest, and three unfinished quests survive a reconnect', async (t) => {
  const { read, offers, send, move, accept, inspect, focus, reload } = await journey(t)
  assert.deepEqual(offers(), ['Q01', 'Q02', 'Q03'])
  assert.equal(objective(read()), '자유 탐험')
  const practice = openEncounter(
    prepareSortie(read(), 'practice', read().lineup, 'practice', 'practice'),
  )
  try {
    assert.ok(practice.tick())
  } finally {
    practice.dispose()
  }
  assert.deepEqual([read().quest, read().xp, read().active], [null, 0, null])
  await send({ kind: 'focus', payload: 'Q02' }, undefined, 'quest.order')
  await move('riverside')
  await accept('Q03', 'knots')
  await inspect('knots', 'outer')
  await move('grassland')
  await accept('Q02', 'tracks')
  await inspect('tracks')
  await move('farm')
  await accept('Q01', 'pen')
  await inspect('driver')
  await focus(null)
  assert.equal((await reload()).paused?.length, 3)
  assert.equal(read().quest, null)
  const broken = structuredClone(read())
  questProgress(broken, 'Q03')!.puzzle!.values.push('inner', 'left', 'right', 'left')
  broken.paused!.find((q) => q.quest === 'Q03')!.step = 'report'
  assert.throws(() => validate(broken))
  assert.deepEqual(offers(), ['Q01', 'Q02', 'Q03'])
  await focus('Q02')
  assert.deepEqual(read().clues, ['tracks'])
  await focus('Q01')
  assert.equal(read().step, 'ready')
  await accept('Q03', 'sodam')
  assert.deepEqual(read().puzzle?.values, ['outer'])
  await move('riverside')
  await inspect('knots', 'inner')
  for (const spot of ['left', 'right', 'left']) await inspect(spot)
  await focus('Q01')
  assert.equal(questProgress(await reload(), 'Q03')?.step, 'report')
  await focus('Q03')
  await send({ kind: 'discover', payload: 'sign' }, 'sign')
  await send({ kind: 'report', payload: 'Q03' }, 'sign')
  await send({ kind: 'focus', payload: 'Q03' }, undefined, 'quest.order')
  await accept('Q04', 'sign')
  await focus(null)
  assert.equal(questProgress(await reload(), 'Q04')?.step, 'ready')
  assert.deepEqual([read().silver, read().xp, read().learned], [20, 100, ['pierce']])
  const duplicate = structuredClone(read())
  duplicate.paused!.push(duplicate.paused![0])
  assert.throws(() => validate(duplicate))
})

test('The river opens both alternative routes but the snowfield needs two completed raids', async (t) => {
  const { read, send, move, accept, inspect, report, win, offers } = await journey(t)
  await move('riverside')
  await accept('Q03', 'knots')
  await inspect('knots', 'outer')
  await inspect('knots', 'inner')
  for (const spot of ['left', 'right', 'left']) await inspect(spot)
  await report('Q03')
  assert.deepEqual(offers(), ['Q01', 'Q02', 'Q04'])
  assert.equal(level(read()), 2)
  await send({
    kind: 'equip',
    payload: { member: 0, edits: [{ id: 'bolt', tech: 'pierce', parent: 'root' }] },
  })
  assert.equal(read().members[0].edits[0].tech, 'pierce')
  await send({ kind: 'equip', payload: { member: 0, edits: [] } })
  await move('riverside')
  await accept('Q04', 'R2')
  const spread = structuredClone(read().lineup)
  spread[0].cell = 'BL'
  await send({ kind: 'arrange', payload: spread })
  await win('R2')
  await inspect('rack')
  await report('Q04')
  assert.deepEqual(offers(), ['Q01', 'Q02', 'Q05', 'Q07'])
  assert.ok(unlocked(read(), 'woodland') && unlocked(read(), 'desert'))
  await move('desert')
  await accept('Q07', 'well')
  for (const spot of ['well', 'panel1', 'panel2', 'panel2', 'panel3', 'panel3', 'panel3'])
    await inspect(spot)
  await report('Q07')
  await move('desert')
  await accept('Q08', 'R4')
  await win('R4')
  await inspect('mirror')
  await report('Q08')
  assert.equal(unlocked(read(), 'snowfield'), false)
  assert.deepEqual(offers(), ['Q01', 'Q02', 'Q05'])
})

test('Battle checkpoints preserve the exact executed tactics, rejecting altered history and focus changes', async (t) => {
  const { read, send, accept, inspect, reload, enter } = await journey(t)
  await accept('Q01', 'mud')
  await inspect('mud')
  const live = await enter('mill')
  t.after(() => live.dispose())
  assert.ok(live.order('guard'))
  while (live.frame < 96) assert.ok(live.tick())
  const { attempt } = live.input
  await send({ kind: 'checkpoint', payload: { attempt, frame: 96, orders: live.orders() } })
  await send({ kind: 'checkpoint', payload: { attempt, frame: 97 } }, undefined, 'checkpoint.invalid')
  await send(
    { kind: 'checkpoint', payload: { attempt, frame: 97, orders: [{ frame: 1, tactic: 'strike' }] } },
    undefined,
    'checkpoint.invalid',
  )
  await send({ kind: 'focus', payload: null }, undefined, 'battle.active')
  const saved = await reload()
  assert.deepEqual(saved.active?.orders, [{ frame: 1, tactic: 'guard' }])
  const resumed = restoreEncounter(live.input, 96, saved)
  t.after(() => resumed.dispose())
  while (live.tick()) {}
  while (resumed.tick()) {}
  const result = resumed.record()
  assert.deepEqual(result, live.record())
  const alternate = openEncounter(live.input)
  t.after(() => alternate.dispose())
  while (alternate.tick()) {}
  await send({ kind: 'finish', payload: alternate.record() }, undefined, 'result.invalid')
  await send({ kind: 'finish', payload: result })
  assert.deepEqual((await reload()).history[0].orders, live.orders())
  assert.equal(read().step, 'after')
})

test('Grassland first, then forest and desert, with the ranch and river completed after the snow rescue', async (t) => {
  const { read, send, move, accept, inspect, report, reload, win, focus, offers } = await journey(t)
  await move('grassland')
  await accept('Q02', 'fence')
  await inspect('fence')
  await inspect('tracks')
  await win('R1')
  await focus(null)
  assert.equal(questProgress(await reload(), 'Q02')?.step, 'after')
  await focus('Q02')
  await inspect('chime')
  await report('Q02')
  assert.deepEqual(offers(), ['Q01', 'Q03', 'Q05'])
  assert.equal(unlocked(read(), 'desert'), false)
  await send({ kind: 'buy', payload: 'scarf' }, 'shop', 'shop.locked')
  await send({ kind: 'buy', payload: 'bell' }, 'shop')
  await send({ kind: 'buy', payload: 'bell' }, 'shop', 'shop.sold')
  await move('woodland')
  await accept('Q05', 'post')
  await inspect('post')
  await inspect('red')
  await report('Q05')
  for (const member of [0, 1] as const)
    await send({
      kind: 'equip',
      payload: { member, edits: [{ id: 'a', tech: 'split', parent: 'root' }] },
    })
  await move('woodland')
  await accept('Q06', 'R3')
  await win('R3')
  await inspect('tree')
  await report('Q06')
  assert.equal(unlocked(read(), 'desert'), true)
  assert.equal(unlocked(read(), 'snowfield'), false)
  await move('desert')
  await accept('Q07', 'well')
  for (const spot of ['well', 'panel1', 'panel2', 'panel2', 'panel3', 'panel3', 'panel3'])
    await inspect(spot)
  await send({ kind: 'accept', payload: 'Q08' }, 'R4', 'quest.order')
  await report('Q07')
  await move('desert')
  await accept('Q08', 'R4')
  await win('R4')
  await inspect('mirror')
  await report('Q08')
  await move('snowfield')
  await accept('Q09', 'shelter')
  await inspect('shelter')
  await inspect('print1', 'rabbit')
  await inspect('print2', 'rabbit')
  await inspect('print3', 'sheep')
  await report('Q09')
  await move('snowfield')
  await accept('Q10', 'R5')
  await win('R5')
  for (const spot of ['rescue', 'wind', 'marker']) await inspect(spot)
  await focus(null)
  await move('farm')
  await reload()
  await move('snowfield')
  assert.equal(read().position.x, -1)
  await focus('Q10')
  await inspect('shelter')
  await report('Q10')
  assert.deepEqual(offers(), ['Q01', 'Q03'])
  await send({ kind: 'accept', payload: 'Q11' }, 'sodam', 'quest.order')
  await move('riverside')
  await accept('Q03', 'knots')
  await inspect('knots', 'outer')
  await inspect('knots', 'inner')
  for (const spot of ['left', 'right', 'left']) await inspect(spot)
  await report('Q03')
  await move('riverside')
  await accept('Q04', 'R2')
  await win('R2')
  await inspect('rack')
  await report('Q04')
  assert.deepEqual(offers(), ['Q01'])
  await accept('Q01', 'mill')
  await inspect('mud')
  await win('mill')
  await inspect('wheel')
  await report('Q01')
  await send({ kind: 'buy', payload: 'scarf' }, 'shop')
  await move('snowfield')
  await accept('Q11', 'summit')
  for (const choice of ['Q02:home', 'Q04:home', 'Q10:home', 'Q06:danger', 'Q08:danger', 'Q09:danger'])
    await inspect('summit', choice)
  await report('Q11')
  await send({ kind: 'endParade', payload: null })
  const done = await reload()
  assert.deepEqual(offers(), [])
  assert.deepEqual([done.xp, level(done), done.silver, done.ending], [1100, 12, 210, 'home'])
  assert.deepEqual(done.owned, ['bell', 'scarf', 'keeperBell'])
  assert.deepEqual(
    done.members.map((m) => m.id),
    [0, 1, 2, 3, 4, 6, 5],
  )
  assert.deepEqual(done.learned, [
    'split',
    'cleanse',
    'echo',
    'stride',
    'nova',
    'guardian',
    'rewind',
    'pierce',
    'recharge',
    'counter',
  ])
  const receipt = (t: Travel, key: string) => t.receipts.findIndex((r) => r.key === trip + '/' + key)
  for (const swap of [
    ['report/Q06', 'report/Q05'],
    ['report/Q09', 'report/Q08'],
    ['report/Q01', 'buy/scarf'],
  ]) {
    const invalid = structuredClone(done)
    const [a, b] = swap.map((k) => receipt(invalid, k))
    const copy = invalid.receipts[a]
    invalid.receipts[a] = invalid.receipts[b]
    invalid.receipts[b] = copy
    assert.throws(() => validate(invalid))
  }
})

test('Flowers teach permanent passives outside quests, once each, and loadouts work at level one', async (t) => {
  const { read, move, reload, send } = await journey(t)
  const learned: string[] = []
  for (const [i, spring] of springs.entries()) {
    const member = ([0, 1, 2] as const)[i]
    const equip = { kind: 'equip', payload: { member, passive: spring.passive } } as const
    const discover = { kind: 'discover', payload: spring.id } as const
    if (spring.region !== read().position.region) await move(spring.region)
    await send(equip, undefined, 'edit.locked')
    await send(discover, undefined, 'field.range')
    await send(discover, spring.id)
    await send(discover, spring.id)
    await send(equip)
    learned.push(spring.passive)
    const current = await reload()
    assert.deepEqual(current.learned, learned)
    assert.deepEqual([current.xp, current.quest, current.silver], [0, null, 0])
    const input = prepareSortie(current, 'practice', current.lineup, 'practice', 'practice')
    assert.equal(input.units.find((u) => u.member === member)?.passive, spring.passive)
    const forged = structuredClone(current)
    forged.seen = forged.seen.filter((s) => s !== spring.id)
    assert.throws(() => validate(forged))
    const missing = structuredClone(current)
    missing.learned.pop()
    assert.throws(() => validate(missing))
  }
})
