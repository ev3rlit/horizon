import assert from 'node:assert/strict'
import test from 'node:test'
import { memoryStore, type SaveStore } from 'everlight-engine/persistence'
import { ok, type Result } from 'everlight-engine/result'
import {
  campaign,
  level,
  nextQuest,
  objective,
  unlocked,
  type Action,
  type Place,
  type Travel,
} from './campaign'
import {
  compileMember,
  openEncounter,
  prepareSortie,
  restoreEncounter,
  type EncounterRun,
} from './encounters'
import { spotsFor } from './field/model'
import { walker } from './field/walk'
import { toWorld } from './field/world'
import { wildlife } from './content/wild'

function value<T>(result: Result<T>) {
  assert.ok(result.ok, result.ok ? '' : JSON.stringify(result.error))
  return result.value
}
function refused(result: Result<unknown>, code: string) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
}

function faultStore() {
  const base = memoryStore()
  let fault: 'none' | 'before' | 'after' | 'receipt' | 'blind' = 'none'
  let writes = 0
  const store: SaveStore = {
    read(...args) {
      if (fault === 'blind') throw Error('read unavailable')
      return base.read(...args)
    },
    async write(...args) {
      writes++
      if (fault === 'before') throw Error('write unavailable')
      const saved = await base.write(...args)
      if (fault === 'after' || fault === 'blind') throw Error('response lost')
      if (fault === 'receipt') return ok(1000)
      return saved
    },
  }
  return {
    store,
    base,
    writes: () => writes,
    set: (mode: typeof fault) => {
      fault = mode
    },
  }
}

async function player(store = memoryStore(), seed = 47341) {
  const c = campaign(store, () => 456)
  let request = 0
  const t = () => c.read()!
  value(await c.create('A', 0, { trip: 'trip', request: 'start', seed }))
  const command = (action: Action, at?: string, token = 'action' + ++request) => {
    const region = t().position.region
    const point = at ? spotsFor(t()).find((p) => p.id === at) : null
    if (at) assert.ok(point, 'missing spot ' + at)
    const position: Place | undefined = point ? { region, x: point.x, z: point.z, facing: 0 } : undefined
    return { trip: 'trip', request: token, ...action, position }
  }
  const send = (...args: Parameters<typeof command>) => c.dispatch(command(...args))
  const apply = async (...args: Parameters<typeof command>) => value(await send(...args))
  const inspect = (id: string) => apply({ kind: 'inspect', payload: id }, id)
  async function mill(id = 'attempt') {
    const input = prepareSortie(t(), 'mill', t().lineup, id)
    await apply({ kind: 'depart', payload: input }, 'mill', id)
    return openEncounter(input)
  }
  async function reachReport() {
    await apply({ kind: 'accept', payload: 'Q01' }, 'sodam')
    await inspect('mud')
    const run = await mill()
    try {
      while (run.tick()) {}
      await apply({ kind: 'finish', payload: run.record() })
    } finally {
      run.dispose()
    }
    await inspect('wheel')
  }
  return { c, t, command, apply, send, mill, inspect, reachReport }
}

const report: Action = { kind: 'report', payload: 'Q01' }
const scarf: Action = { kind: 'buy', payload: 'scarf' }

function pose(run: EncounterRun) {
  return {
    frame: run.frame,
    units: run.fighters.map((f) => [
      f.x,
      f.z,
      f.hp,
      f.nextAttack,
      f.release,
      f.skillReady,
      f.passiveReady,
      f.started,
      f.stun,
      f.body.actor.read('Mana'),
      f.body.actor.read('Ward'),
      f.body.actor.read('Barrier'),
      f.body.actor.readTagCount('Rest'),
    ]),
    missiles: run.missiles.map(({ cast, ...m }) => ({
      ...m,
      at: cast.at,
      ratio: cast.ratio,
      source: cast.source.animal.id,
    })),
    moments: run.moments,
  }
}

for (const [seed, frame, health, missiles] of [
  [47341, 809, [120, 105, 128, 0, 0], 4],
  [47342, 965, [120, 125, 128, 0, 0], 3],
] as const)
  test(
    'P0 · ' +
      seed +
      ' reconstructs the moving mill battle from tick 96, then saves victory, rope and report separately',
    async (t) => {
      const { c, apply, send, t: read, mill, inspect } = await player(memoryStore(), seed)
      t.after(() => c.dispose())
      await inspect('driver')
      await apply({ kind: 'accept', payload: 'Q01' }, 'sodam')
      assert.equal(read().step, 'ready')
      const run = await mill()
      t.after(() => run.dispose())
      while (run.frame < 96) assert.ok(run.tick())
      assert.equal(run.missiles.length, missiles)
      const checkpoint: Action = {
        kind: 'checkpoint',
        payload: { attempt: run.input.attempt, frame: 96 },
      }
      await apply(checkpoint)
      refused(await send(checkpoint), 'checkpoint.invalid')
      refused(
        await send({
          kind: 'checkpoint',
          payload: { attempt: run.input.attempt, frame: run.input.limit },
        }),
        'checkpoint.invalid',
      )
      refused(await send({ kind: 'rename', payload: { member: 1, name: '봄' } }), 'battle.active')
      const { active } = value(await c.load('A'))
      assert.ok(active)
      const resumed = restoreEncounter(active.input, active.frame)
      t.after(() => resumed.dispose())
      assert.deepEqual(pose(run), pose(resumed))
      while (run.tick()) {
        assert.ok(resumed.tick())
        assert.deepEqual(pose(run), pose(resumed), 'resume mismatch on tick ' + run.frame)
      }
      const outcome = run.record()
      assert.deepEqual(resumed.record(), outcome)
      assert.equal(outcome.frame, frame)
      assert.deepEqual(
        outcome.units.map((u) => u.hp),
        health,
      )
      assert.equal(outcome.end, 'won')
      refused(await send({ kind: 'finish', payload: structuredClone(outcome) }), 'result.invalid')
      await apply({ kind: 'finish', payload: outcome })
      refused(await send({ kind: 'finish', payload: outcome }), 'attempt.closed')
      const after = value(await c.load('A'))
      assert.equal(after.step, 'after')
      assert.match(objective(after), /물레/)
      assert.deepEqual([after.xp, after.silver, after.active], [0, 0, null])
      refused(await send(report, 'sodam'), 'quest.step')
      await apply({ kind: 'travel', payload: 'farm' })
      await inspect('wheel')
      const rope = value(await c.load('A'))
      assert.equal(rope.step, 'report')
      assert.equal(rope.clues.includes('wheel'), true)
      assert.equal(rope.learned.length, 0)
      refused(await send(report, 'wheel'), 'report.place')
      await apply(report, 'sodam')
      const paid = value(await c.load('A'))
      assert.deepEqual(
        [paid.quest, paid.step, paid.xp, paid.silver, paid.learned],
        [null, 'idle', 100, 20, ['counter']],
      )
      assert.equal(nextQuest(paid), 'Q02')
      assert.equal(unlocked(paid, 'grassland'), true)
      refused(await send(report, 'sodam'), 'report.duplicate')
    },
  )

test('P0 · a retreat cannot finish a different attempt with the same seed or consume an extra attempt', async (t) => {
  const { c, apply, send, mill, inspect, t: read } = await player()
  t.after(() => c.dispose())
  await apply({ kind: 'accept', payload: 'Q01' }, 'sodam')
  await inspect('mud')
  const first = await mill('first')
  t.after(() => first.dispose())
  const old = first.record(true)
  await apply({ kind: 'retreat', payload: old })
  assert.equal(read().step, 'ready')
  assert.equal(read().active, null)
  refused(await send({ kind: 'depart', payload: first.input }, 'mill', 'first'), 'attempt.closed')
  const second = await mill('second')
  t.after(() => second.dispose())
  const revision = c.revision()
  refused(await send({ kind: 'retreat', payload: old }), 'attempt.stale')
  assert.equal(c.revision(), revision)
  assert.equal(read().active!.input.attempt, 'trip/attempt/second')
  assert.equal(read().history.length, 1)
})

test('P1 · names, slots, arrival range, locks and story evidence are validated before a write', async (t) => {
  const faults = faultStore()
  const { c, apply, send, inspect, t: read } = await player(faults.store)
  t.after(() => c.dispose())
  assert.equal(value(await c.peek('B')), null)
  assert.equal(read().keeper, '하루')
  refused(await c.create('B', 0, { trip: 'other', request: 'new', keeper: ' \t' }), 'name.invalid')
  refused(await c.create('B', 0, { trip: 'bad/id', request: 'new' }), 'request.invalid')
  refused(await send({ kind: 'accept', payload: 'Q04' }, 'sodam'), 'quest.order')
  refused(await send({ kind: 'accept', payload: 'Q01' }), 'field.range')
  refused(await send({ kind: 'travel', payload: 'woodland' }, 'exit'), 'route.locked')
  refused(await send({ kind: 'story', payload: { member: 3, spot: 'fence' } }, 'pen'), 'story.locked')
  refused(
    await send({ kind: 'story', payload: { member: 2, spot: 'bead', choice: 'stone' } }, 'bead'),
    'puzzle.hint',
  )
  refused(await send({ kind: 'equip', payload: { member: 2, passive: 'counter' } }), 'edit.locked')
  refused(await send({ kind: 'equip', payload: { member: 2, gear: 'scarf' } }), 'gear.unowned')
  refused(await send(scarf, 'shop'), 'shop.locked')
  assert.equal(faults.writes(), 1)
  await inspect('pen')
  await apply({ kind: 'story', payload: { member: 2, spot: 'bead', choice: 'wood' } }, 'bead')
  assert.deepEqual(read().stories, [{ id: 2, stage: 1, step: 'done' }])
  await apply({ kind: 'rename', payload: { member: 0, name: ' 하\u1102\u1161 ' } })
  assert.equal(read().members[0].name, '하나')
  const before = read()
  value(await c.create('B', 0, { trip: 'other', request: 'new', keeper: ' 보리 ' }))
  assert.equal(read().keeper, '보리')
  assert.equal(c.slot(), 'B')
  assert.deepEqual(value(await c.load('A')), before)
  assert.equal(value(await c.peek('C')), null)
  value(await c.create('A', c.revision(), { trip: 'replacement', request: 'replace' }))
  refused(await send({ kind: 'save', payload: null }), 'trip.stale')
  assert.equal(read().trip, 'replacement')
})

test('P0/P3 · writes that fail before and after commit, wrong receipts and two tabs pay once', async (t) => {
  const faults = faultStore()
  const { c, command, apply, send, reachReport, t: read } = await player(faults.store)
  const rival = campaign(faults.store)
  t.after(() => {
    c.dispose()
    rival.dispose()
  })
  await reachReport()
  const before = read(),
    revision = c.revision()
  value(await rival.load('A'))
  const ask = command(report, 'sodam', 'claim')
  faults.set('before')
  refused(await c.dispatch(ask), 'save.write')
  assert.equal(read(), before)
  assert.equal(c.revision(), revision)
  assert.deepEqual(value(await c.peek('A'))!.travel, before)
  faults.set('after')
  assert.deepEqual(value(await c.dispatch(ask)), {
    request: 'claim',
    revision: revision + 1,
    recovered: true,
    events: ['report'],
  })
  assert.equal(read().silver, 20)
  assert.equal(read().xp, 100)
  faults.set('none')
  refused(await rival.dispatch(command(report, 'sodam', 'other-claim')), 'report.duplicate')
  assert.equal(rival.read()!.silver, 20)
  const first = command(scarf, 'shop', 'buy')
  const second = command(scarf, 'shop', 'other-buy')
  faults.set('receipt')
  const result = await Promise.all([c.dispatch(first), rival.dispatch(second)])
  assert.equal(result.filter((r) => r.ok).length, 1)
  assert.equal(result.filter((r) => !r.ok && r.error.code === 'shop.sold').length, 1)
  assert.deepEqual(read().owned, ['scarf'])
  assert.equal(read().silver, 5)
  faults.set('none')
  refused(await send(scarf, 'shop'), 'shop.sold')
  await apply({ kind: 'equip', payload: { member: 2, gear: 'scarf' } })
  assert.equal(compileMember(read().members[2], level(read())).stats.health, 140)
  await apply({ kind: 'equip', payload: { member: 0, gear: 'scarf' } })
  assert.deepEqual(
    read().members.map((m) => m.gear),
    ['scarf', null, null],
  )
  assert.equal(read().silver, 5)
})

test('P3 · no second writer or success event while the commit cannot be confirmed', async (t) => {
  const faults = faultStore()
  const { c, command, send, t: read } = await player(faults.store)
  t.after(() => c.dispose())
  faults.set('blind')
  const request = command({ kind: 'rename', payload: { member: 1, name: '저녁' } }, undefined, 'rename')
  const pending = c.dispatch(request)
  refused(await send({ kind: 'save', payload: null }), 'save.busy')
  refused(await pending, 'save.unresolved')
  assert.equal(read().members[1].name, '곶감')
  faults.set('none')
  refused(await c.dispatch(request), 'save.unresolved')
  const recovered = value(await c.load('A'))
  assert.equal(recovered.members[1].name, '저녁')
  assert.equal(c.revision(), 2)
  refused(await c.dispatch(request), 'request.duplicate')
  assert.equal(faults.writes(), 2)
})

test('P1 · a lost first receipt is recoverable and unreadable data never looks like an empty slot', async (t) => {
  const faults = faultStore()
  faults.set('after')
  const c = campaign(faults.store)
  t.after(() => c.dispose())
  assert.equal(value(await c.create('A', 0, { trip: 'x', request: 'a' })).recovered, true)
  const key = 'SpellimalsRPG/A'
  const loaded = value(await faults.base.read(key))!
  const data = JSON.parse(loaded.text)
  const saved: Travel = data.snapshot.processors[0].state
  saved.silver = 70
  data.revision = 2
  value(await faults.base.write(key, 1, JSON.stringify(data)))
  refused(await c.peek('A'), 'travel.invalid')
  refused(await c.create('A', 2, { trip: 'y', request: 'b' }), 'travel.invalid')
  data.revision = 3
  data.gameVersion = 3
  value(await faults.base.write(key, 2, JSON.stringify(data)))
  refused(await c.load('A'), 'save.newer')
  assert.equal(c.read()!.silver, 0)
  assert.equal(c.revision(), 1)
})

test('P2–P4 · recover the Q02 receipt past a newer save, transfer one scarf and continue Q03 by radio', async (t) => {
  const base = memoryStore()
  let intercept = false
  const store: SaveStore = {
    read: base.read,
    async write(...args) {
      const result = await base.write(...args)
      if (!intercept || !result.ok) return result
      intercept = false
      const other = campaign(base)
      try {
        value(await other.load('A'))
        value(
          await other.dispatch({
            trip: 'trip',
            request: 'later',
            kind: 'rename',
            payload: { member: 3, name: '찐빵이' },
          }),
        )
      } finally {
        other.dispose()
      }
      throw Error('the response arrived after a second writer')
    },
  }
  const { c, apply, send, t: read, reachReport, inspect } = await player(store)
  t.after(() => c.dispose())
  await reachReport()
  await apply(report, 'sodam')
  await apply(scarf, 'shop')
  assert.equal(read().silver, 5)
  await apply({ kind: 'equip', payload: { member: 2, gear: 'scarf' } })
  await apply({ kind: 'accept', payload: 'Q02' }, 'sodam')
  refused(await send({ kind: 'travel', payload: 'grassland' }, 'shop'), 'route.locked')
  await apply({ kind: 'travel', payload: 'grassland' }, 'exit')
  await inspect('tracks')
  assert.equal(read().step, 'investigate')
  await inspect('fence')
  const selection = structuredClone(read().lineup)
  selection[0].cell = 'BL'
  const input = prepareSortie(read(), 'R1', selection, 'lama')
  await apply({ kind: 'depart', payload: input }, 'R1', 'lama')
  const fight = openEncounter(input)
  try {
    while (fight.tick()) {}
    const result = fight.record()
    assert.equal(result.end, 'won')
    await apply({ kind: 'finish', payload: result })
  } finally {
    fight.dispose()
  }
  await inspect('chime')
  await apply({ kind: 'discover', payload: 'sign' }, 'sign')
  refused(await send({ kind: 'report', payload: 'Q02' }, 'sign'), 'report.place')
  await apply({ kind: 'travel', payload: 'farm' })
  const revision = c.revision()
  intercept = true
  const recovered = await apply({ kind: 'report', payload: 'Q02' }, 'sodam', 'take-home')
  assert.equal(recovered.recovered, true)
  assert.equal(recovered.revision, revision + 2)
  assert.equal(read().lastRequest, 'later')
  assert.deepEqual(
    [read().members[3].name, read().silver, read().xp, read().learned],
    ['찐빵이', 35, 200, ['counter', 'split']],
  )
  const health = () =>
    read()
      .members.slice(2)
      .map((m) => compileMember(m, level(read())).stats.health)
  assert.deepEqual(health(), [144, 132])
  await apply({ kind: 'equip', payload: { member: 3, gear: 'scarf' } })
  assert.deepEqual(health(), [136, 140])
  refused(await send({ kind: 'report', payload: 'Q02' }, 'sodam'), 'report.duplicate')
  await apply({ kind: 'accept', payload: 'Q03' }, 'sodam')
  await apply({ kind: 'travel', payload: 'riverside' }, 'exit')
  await apply({ kind: 'discover', payload: 'sign' }, 'sign')
  const knot = (choice: string): Action => ({ kind: 'solve', payload: { spot: 'knots', choice } })
  refused(await send(knot('inner'), 'knots'), 'puzzle.hint')
  await apply(knot('outer'), 'knots')
  await apply(knot('inner'), 'knots')
  await inspect('left')
  refused(await send({ kind: 'inspect', payload: 'left' }, 'left'), 'puzzle.hint')
  assert.deepEqual(value(await c.load('A')).puzzle?.values, ['outer', 'inner', 'left'])
  await inspect('right')
  await inspect('left')
  await apply({ kind: 'report', payload: 'Q03' }, 'sign')
  await apply({ kind: 'accept', payload: 'Q04' }, 'sign')
  assert.equal(read().position.region, 'riverside')
  assert.equal(read().step, 'ready')
  assert.equal(read().silver, 55)
})

test('P1 · changing slots prevents an earlier save response from replacing the visible journey', async (t) => {
  const base = memoryStore()
  let hold = false
  let release!: () => void
  const pause = new Promise<void>((resolve) => {
    release = resolve
  })
  const storage: SaveStore = {
    read: base.read,
    async write(...args) {
      const saved = await base.write(...args)
      if (hold) await pause
      return saved
    },
  }
  const { c, send } = await player(storage)
  t.after(() => c.dispose())
  value(await c.create('B', 0, { trip: 'travel-b', request: 'create-b' }))
  value(await c.load('A'))
  hold = true
  const writing = send({ kind: 'rename', payload: { member: 2, name: '구름' } })
  value(await c.load('B'))
  release()
  refused(await writing, 'trip.stale')
  assert.equal(c.slot(), 'B')
  assert.equal(c.read()!.members[2].name, '인절미')
  assert.equal(value(await c.load('A')).members[2].name, '구름')
})

test('P0 · an unsupported combat version can be cancelled without resetting the trip', async (t) => {
  const store = memoryStore()
  const { c, apply, t: read, mill, inspect } = await player(store)
  t.after(() => c.dispose())
  await apply({ kind: 'accept', payload: 'Q01' }, 'sodam')
  await inspect('mud')
  const run = await mill()
  run.dispose()
  const key = 'SpellimalsRPG/A'
  const loaded = value(await store.read(key))!
  const data = JSON.parse(loaded.text)
  const saved: Travel = data.snapshot.processors[0].state
  saved.active!.input.rules++
  data.revision++
  value(await store.write(key, loaded.revision, JSON.stringify(data)))
  const { active } = value(await c.load('A'))
  assert.ok(active)
  assert.throws(() => restoreEncounter(active.input, active.frame), /encounter.version/)
  await apply({ kind: 'cancel', payload: active.input.attempt })
  assert.equal(read().step, 'ready')
  assert.deepEqual(read().position, active.entrance)
  assert.deepEqual([read().active, read().xp, read().silver, read().history], [null, 0, 0, []])
})

test('Crossing a region on foot saves coordinates before any quest and restores the same world position', async (t) => {
  const store = memoryStore()
  const { c, t: read, command, send, apply } = await player(store)
  t.after(() => c.dispose())
  const run = walker()
  run.sync(read())
  const goal = { x: 7, z: -6 }
  const target = toWorld('snowfield', goal)
  assert.ok(run.walkTo(goal, 'snowfield'))
  const visited = new Set([read().position.region])
  const save = (position: Place) => c.dispatch({ ...command({ kind: 'save', payload: null }), position })
  for (let frame = 0; frame < 2500 && run.walking(); frame++) {
    run.step(0, 0, 1 / 60)
    const p = run.place()
    if (p.region === read().position.region) continue
    visited.add(p.region)
    value(await save(p))
    assert.deepEqual(read().position, p)
    const behind = run.sample(1.8)
    run.sync(read())
    assert.deepEqual(run.sample(1.8), behind)
    assert.deepEqual(run.destination(), target)
    const other = campaign(store)
    const restored = walker()
    try {
      restored.sync(value(await other.load('A')))
      assert.deepEqual(restored.place(), p)
      assert.equal(restored.sample(0).x, run.sample(0).x)
      assert.equal(restored.sample(0).z, run.sample(0).z)
    } finally {
      other.dispose()
    }
  }
  assert.deepEqual([...visited], ['farm', 'grassland', 'snowfield'])
  assert.equal(run.walking(), false)
  value(await save(run.place()))
  await apply({ kind: 'discover', payload: 'shelter' }, 'shelter')
  assert.deepEqual(value(await c.load('A')).signs, ['snowfield'])
  assert.deepEqual([read().xp, read().quest, read().learned], [0, null, []])
  refused(await send({ kind: 'accept', payload: 'Q09' }, 'shelter'), 'quest.order')
  await apply({ kind: 'travel', payload: 'farm' })
  await apply({ kind: 'travel', payload: 'snowfield' })
  assert.equal(read().position.region, 'snowfield')
  assert.equal(read().quest, null)
  const revision = c.revision()
  for (const position of [
    { region: 'snowfield', x: 13.1, z: 0, facing: 0 },
    { region: 'grassland', x: 0, z: -10, facing: 0 },
    { region: 'riverside', x: 4, z: -7, facing: 0 },
    { region: 'farm', x: 0, z: 0, facing: 0 },
    { region: 'farm', x: 13, z: 0, facing: 0 },
  ] as Place[])
    refused(await save(position), 'field.range')
  assert.equal(c.revision(), revision)
})

test('Wild discoveries require a genuine local victory for the current team and pay once', async (t) => {
  const { c, t: read, apply, send } = await player()
  t.after(() => c.dispose())
  const wild = wildlife.find((w) => w.region === 'farm')!
  const request = 'first-duel'
  const input = prepareSortie(read(), wild.encounter, read().lineup, request, 'wild')
  const fight = openEncounter(input)
  t.after(() => fight.dispose())
  while (fight.tick()) {}
  const record = fight.record()
  assert.equal(record.end, 'won')
  const tame: Action = { kind: 'tame', payload: record }
  for (const kind of ['discover', 'inspect'] as const)
    refused(await send({ kind, payload: wild.id }, wild.id), 'result.invalid')
  refused(await send({ kind: 'solve', payload: { spot: wild.id } }, wild.id), 'result.invalid')
  refused(
    await send({ kind: 'tame', payload: structuredClone(record) }, wild.id, request),
    'result.invalid',
  )
  refused(await send(tame, 'pen', request), 'field.range')
  refused(await send(tame, wild.id, 'changed-request'), 'result.invalid')
  const retreat = openEncounter(input)
  t.after(() => retreat.dispose())
  refused(
    await send({ kind: 'tame', payload: retreat.record(true) }, wild.id, request),
    'result.invalid',
  )
  const stale = structuredClone(read().lineup)
  stale[0].cell = 'BL'
  await apply({ kind: 'arrange', payload: stale })
  refused(await send(tame, wild.id, request), 'result.invalid')
  await apply({ kind: 'arrange', payload: input.lineup })
  assert.deepEqual([read().seen, read().learned], [[], []])
  await apply(tame, wild.id, request)
  const saved = value(await c.load('A'))
  assert.deepEqual([saved.seen, saved.learned], [[wild.id], [wild.passive]])
  assert.deepEqual(
    [saved.quest, saved.xp, saved.silver, saved.active, saved.history, saved.receipts],
    [null, 0, 0, null, [], []],
  )
  refused(await send(tame, wild.id, request), 'wild.tamed')
  await apply({ kind: 'equip', payload: { member: 1, passive: wild.passive } })
  assert.equal(value(await c.load('A')).members[1].passive, wild.passive)
})
