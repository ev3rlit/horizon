/** Headless contract checks. Uses the same positions, commands, checkpoints and GAS worlds as the client. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { memoryStore } from 'everlight-engine/persistence'
import {
  campaign,
  level,
  reported,
  type Action,
  type Encounter,
  type MemberId,
  type QuestId,
  type Seat,
} from './campaign'
import {
  compileMember,
  openEncounter,
  prepareSortie,
  replayRecord,
  restoreEncounter,
  type BattleRecord,
} from './encounters'
import { initialMember } from './content/animals'
import type { EncounterRun } from './encounters'
import { ground, places, completed } from './field/model'
import type { HabitatId } from './habitats'
import { replay } from './journey'

type Route = 'direct' | 'complete'
const reports: QuestId[] = ['Q01', 'Q02', 'Q03', 'Q04', 'Q05', 'Q06', 'Q07', 'Q08', 'Q09', 'Q10', 'Q11']
const balances = {
  direct: [20, 50, 70, 100, 120, 150, 170, 200, 220, 250, 250],
  complete: [5, 10, 30, 20, 40, 20, 40, 10, 30, 60, 60],
}
const shops: Partial<Record<QuestId, string>> = {
  Q01: 'scarf',
  Q02: 'bell',
  Q04: 'knot',
  Q06: 'brooch',
  Q08: 'saddle',
}
const phases = [1, 1, 2, 2, 8, 11, 11]

export function parsePhase(args: string[]) {
  if (args.length !== 1 || !/^P[0-6]$/.test(args[0])) throw Error('Expected one phase, P0 through P6')
  return Number(args[0].at(-1))
}
function compareRecord(record: BattleRecord, speed: number) {
  const fight = openEncounter(record.input)
  try {
    while (!fight.finished()) for (let i = 0; i < speed; i++) if (!fight.tick()) break
    assert.deepEqual(fight.record(), record)
  } finally {
    fight.dispose()
  }
}
export async function playCampaign(phase: number, route: Route) {
  assert.ok(Number.isInteger(phase) && phase >= 0 && phase <= 6)
  const complete = route === 'complete'
  const seed = complete ? 47342 : 47341
  const trip = 'trip-' + seed
  let seq = 0
  const request = () => 'command-' + ++seq
  const store = memoryStore()
  const open = () => campaign(store, () => 1700000000000 + seq)
  let slot = open()
  const t = () => slot.read()!
  const frames: Record<string, number> = {}
  const silver: number[] = []
  const checked: string[] = []
  const summary = () => ({
    route,
    seed,
    checked,
    frames,
    reports: reports.filter((id) => reported(t(), id)).length,
    level: level(t()),
    members: t().members.length,
    stories: t().stories.filter((s) => s.step === 'done').length,
    purchases: t().owned.filter((k) => k !== 'keeperBell').length,
    silver,
    ending: t().ending,
    revision: slot.revision(),
  })
  async function reload() {
    const previous = t(),
      revision = slot.revision()
    slot.dispose()
    slot = open()
    const next = await slot.load('A')
    assert.ok(next.ok, JSON.stringify(next.ok ? null : next.error))
    assert.equal(slot.revision(), revision)
    assert.deepEqual(t(), previous)
  }
  function location(id: string) {
    const { position } = t()
    const { region } = position
    const spot = places[region].find((s) => s.id === id)
    assert.ok(spot, region + '/' + id)
    const map = ground(region, completed(t(), 0))
    const steps = map.route(position, spot)
    let feet = { x: position.x, z: position.z }
    for (const p of steps) feet = map.move(feet, p)
    assert.ok(Math.hypot(feet.x - spot.x, feet.z - spot.z) < 0.001, region + '/' + id + ' unreachable')
    return { region, ...feet, facing: 0 }
  }
  async function send(action: Action, spot?: string, id = request()) {
    const before = slot.revision()
    const result = await slot.dispatch({
      ...action,
      trip,
      request: id,
      ...(spot ? { position: location(spot) } : {}),
    })
    if (!result.ok)
      throw Error(
        [route, seq, t().quest, t().position.region, spot, action.kind, result.error.code].join(' / '),
        { cause: result.error },
      )
    assert.equal(slot.revision(), before + 1)
    return result.value
  }
  const inspect = (spot: string) => send({ kind: 'inspect', payload: spot }, spot)
  const solve = (spot: string, choice?: string) =>
    choice === undefined ? inspect(spot) : send({ kind: 'solve', payload: { spot, choice } }, spot)
  const travel = (region: HabitatId) =>
    send(
      { kind: 'travel', payload: region },
      region === 'farm' || t().signs.includes(region) ? undefined : 'exit',
    )
  const discover = (spot: string) => send({ kind: 'discover', payload: spot }, spot)
  const story = async (member: MemberId, ...spots: string[]) => {
    for (const spot of spots)
      await send(
        { kind: 'story', payload: { member, spot, ...(member === 2 ? { choice: 'wood' } : {}) } },
        spot,
      )
    assert.ok(completed(t(), member))
  }
  async function accept(id: QuestId) {
    if (t().position.region !== 'farm') await travel('farm')
    await send({ kind: 'accept', payload: id }, 'sodam')
  }
  async function report(id: QuestId) {
    const i = reports.indexOf(id)
    if (t().position.region !== 'farm') await travel('farm')
    assert.equal(t().step, 'report')
    await send({ kind: 'report', payload: id }, 'sodam')
    assert.equal(level(t()), i + 2)
    assert.equal(t().xp, (i + 1) * 100)
    const product = shops[id]
    if (complete && product) await send({ kind: 'buy', payload: product }, 'shop')
    silver.push(t().silver)
    assert.equal(t().silver, balances[route][i])
    assert.ok(reported(t(), id))
    checked.push(id)
  }
  async function encounter(encounter: Encounter, selection: Seat[] = t().lineup, rematch = false) {
    const token = request(),
      before = t()
    const input = prepareSortie(before, encounter, selection, token, rematch ? 'rematch' : 'story')
    let fight = openEncounter(input)
    try {
      await send({ kind: 'depart', payload: input }, rematch ? 'tower' : encounter, token)
      assert.equal(t().active?.frame, 0)
      while (fight.tick()) {
        if (fight.finished()) break
        const frame = fight.frame
        const mid = encounter === 'mill' && frame === 96
        if (mid || frame % 300 === 0) {
          await send({ kind: 'checkpoint', payload: { attempt: input.attempt, frame } })
          if (mid) {
            assert.equal(fight.missiles.length, complete ? 3 : 4)
            fight.dispose()
            await reload()
            const saved = t()
            assert.throws(
              () => restoreEncounter(input, frame, { ...saved, seed: saved.seed + 1 }),
              /checkpoint.invalid/,
            )
            fight = restoreEncounter(saved.active!.input, saved.active!.frame, saved)
            checked.push('resume/96')
          }
        }
      }
      const result = fight.record()
      assert.equal(result.end, 'won', encounter + ' ended at ' + result.frame)
      await send({ kind: 'finish', payload: result })
      assert.equal(t().active, null)
      assert.deepEqual([t().xp, t().silver], [before.xp, before.silver])
      assert.equal(t().step, rematch ? before.step : 'after')
      frames[encounter + (rematch ? '-rematch' : '')] = result.frame
      if (phase === 6) for (const speed of [1, 2, 4]) compareRecord(result, speed)
      return result
    } finally {
      fight.dispose()
    }
  }
  try {
    const created = await slot.create('A', 0, { trip, request: request(), seed })
    assert.ok(created.ok)
    if (phase >= 1) {
      for (const key of ['B', 'C'] as const) {
        assert.ok(
          (await slot.create(key, 0, { trip: trip + '-' + key, request: request(), seed: seed + 1 })).ok,
        )
        assert.equal(slot.read()!.xp, 0)
      }
      assert.ok((await slot.load('A')).ok)
      assert.equal(t().trip, trip)
      checked.push('slots')
    }
    await accept('Q01')
    await inspect(complete ? 'driver' : 'mud')
    const mill = await encounter('mill')
    assert.deepEqual(
      [mill.frame, ...mill.units.map((u) => u.hp)],
      complete ? [965, 120, 125, 128, 0, 0] : [809, 120, 105, 128, 0, 0],
    )
    await inspect('wheel')
    await report('Q01')
    await reload()
    if (phase === 0) return summary()
    const prior = t(),
      revision = slot.revision()
    for (const passive of ['mercy', 'counter'] as const) {
      const draft = { ...t().members[2], passive }
      const practice = openEncounter(
        prepareSortie(t(), 'practice', [{ member: 2, cell: 'FC' }], request(), 'practice', {
          layout: 'charge',
          draft,
        }),
      )
      try {
        while (practice.tick()) {}
        assert.equal(
          practice.moments.some((m) => m.kind === 'interrupt'),
          passive === 'counter',
        )
      } finally {
        practice.dispose()
      }
    }
    assert.equal(t(), prior)
    assert.equal(slot.revision(), revision)
    checked.push('practice')
    if (phase === 1) return summary()
    await accept('Q02')
    await travel('grassland')
    await discover('sign')
    await inspect('fence')
    await inspect('tracks')
    const seats = structuredClone(t().lineup)
    if (complete) await send({ kind: 'equip', payload: { member: 2, passive: 'counter' } })
    else seats[0].cell = 'BL'
    const raid = await encounter('R1', seats)
    const beam = raid.moments.filter((m) => m.castId === 'R1/line/240')
    assert.deepEqual(
      beam.flatMap((m) => m.hits).map((h) => h.unit),
      complete ? [] : ['ally/1'],
    )
    assert.equal(
      beam.some((m) => m.kind === 'interrupt' && m.frame === 270),
      complete,
    )
    await inspect('chime')
    await report('Q02')
    assert.equal(t().members.length, 4)
    for (const member of [0, 1] as const)
      await send({
        kind: 'equip',
        payload: { member, edits: [{ id: 'a', tech: 'split', parent: 'root' }] },
      })
    if (!complete) await send({ kind: 'equip', payload: { member: 2, passive: 'counter' } })
    await reload()
    for (const layout of ['line', 'miss'] as const) {
      const run = openEncounter(
        prepareSortie(t(), 'practice', [{ member: 0, cell: 'FC' }], request(), 'practice', { layout }),
      )
      try {
        while (run.frame < 200) assert.ok(run.tick())
        assert.equal(
          run.moments.filter((m) => m.kind === 'cast' && m.element === 'bolt').length,
          layout === 'line' ? 3 : 0,
        )
      } finally {
        run.dispose()
      }
    }
    checked.push('split')
    if (phase === 2) return summary()
    if (complete) {
      const hp = () =>
        t()
          .members.slice(2)
          .map((m) => compileMember(m, 3).stats.health)
      await send({ kind: 'equip', payload: { member: 2, gear: 'scarf' } })
      assert.deepEqual(hp(), [144, 132])
      await send({ kind: 'equip', payload: { member: 3, gear: 'scarf' } })
      assert.deepEqual(hp(), [136, 140])
    }
    await accept('Q03')
    if (complete) {
      await send({ kind: 'rename', payload: { member: 0, name: '빵이' } })
      assert.equal(replayRecord(raid).input.units[0].name, '식빵')
      const retry = await encounter('R1', t().lineup, true)
      assert.equal(retry.input.units[0].name, '빵이')
      assert.ok(t().history.some((r) => r.input.attempt === raid.input.attempt))
      assert.equal(t().quest, 'Q03')
      checked.push('rematch')
    }
    if (phase === 3) return summary()
    if (complete) {
      await story(0, 'gap', 'dirt1', 'dirt2', 'dirt3')
      await story(2, 'bead')
      await travel('grassland')
      await story(3, 'fence', 'fence')
    }
    await travel('riverside')
    await discover('sign')
    await solve('knots', 'outer')
    await solve('knots', 'inner')
    for (const spot of ['left', 'right', 'left']) await solve(spot)
    if (complete) await story(1, 'line', 'near', 'far', 'middle')
    await report('Q03')
    await accept('Q04')
    await travel('riverside')
    await encounter('R2')
    await inspect('rack')
    await report('Q04')
    await accept('Q05')
    if (complete) {
      await travel('riverside')
      await story(5, 'arrow1', 'arrow2')
      await send({ kind: 'travel', payload: 'woodland' }, 'arrow2')
    } else await travel('woodland')
    await discover('sign')
    await solve('post')
    await solve('red')
    await report('Q05')
    await accept('Q06')
    await travel('woodland')
    await encounter('R3')
    await inspect('tree')
    await report('Q06')
    await accept('Q07')
    if (complete) {
      await travel('woodland')
      await story(4, 'post', 'house')
    }
    await travel('desert')
    await discover('sign')
    await solve('well')
    for (const spot of ['panel1', 'panel2', 'panel2', 'panel3', 'panel3', 'panel3']) await solve(spot)
    await report('Q07')
    await accept('Q08')
    await travel('desert')
    await encounter('R4')
    await inspect('mirror')
    await report('Q08')
    if (phase === 4) return summary()
    await accept('Q09')
    await travel('snowfield')
    await discover('shelter')
    await solve('shelter')
    await solve('print1', 'rabbit')
    await solve('print2', 'rabbit')
    await solve('print3', 'sheep')
    await report('Q09')
    await accept('Q10')
    await travel('snowfield')
    await encounter('R5')
    await solve('rescue')
    await solve('wind')
    await reload()
    assert.deepEqual(t().puzzle?.values, ['rescue', 'wind'])
    await solve('marker')
    await solve('shelter')
    await report('Q10')
    await accept('Q11')
    await travel('snowfield')
    await solve('summit', 'Q02:danger')
    for (const choice of ['Q04:home', 'Q06:danger', 'Q08:danger', 'Q09:danger', 'Q10:home'])
      await solve('summit', choice)
    assert.equal(t().step, 'investigate')
    await solve('summit', 'Q02:home')
    await report('Q11')
    assert.equal(t().ending, 'parade')
    await send({ kind: 'endParade', payload: null })
    if (complete) {
      await travel('desert')
      await story(6, 'cart', 'well')
      await travel('farm')
    }
    await reload()
    assert.equal(t().ending, 'home')
    assert.equal(t().members.length, 7)
    assert.equal(level(t()), 12)
    assert.deepEqual(silver, balances[route])
    assert.equal(t().owned.length, complete ? 6 : 1)
    assert.ok(t().owned.includes('keeperBell'))
    assert.equal(t().stories.filter((s) => s.step === 'done').length, complete ? 7 : 0)
    if (phase === 6) checked.push('1x/2x/4x')
    return summary()
  } finally {
    slot.dispose()
  }
}

function observe(run: EncounterRun) {
  return structuredClone({
    frame: run.frame,
    events: run.events,
    hazards: run.hazards(),
    shots: run.missiles.map((v) => [v.id, v.x, v.y, v.z, v.age, v.heading, v.pierce]),
    party: run.fighters.map((f) => ({
      x: f.x,
      z: f.z,
      key: run.actorKey(f.body.actor.id),
      hp: f.hp,
      charge: f.release,
      passive: f.passiveReady,
      skill: f.skillReady,
      energy: f.body.actor.read('Mana'),
      ward: f.body.actor.read('Ward'),
      barrier: f.body.actor.read('Barrier'),
    })),
  })
}
// Reopen each pre-event frame independently. The comparison includes the last
// rendered tick and all subsequent events, not just the serialized checkpoint.
export function compareFirstRaid() {
  const cases = []
  for (const variant of ['A', 'B', 'C']) {
    const members = ([0, 1, 2] as const).map(initialMember)
    if (variant === 'C') members[2].passive = 'counter'
    const lineup: Seat[] = [
      { member: 0, cell: variant === 'B' ? 'BL' : 'BC' },
      { member: 1, cell: 'FC' },
      { member: 2, cell: 'BR' },
    ]
    const input = prepareSortie(
      { trip: 'r1', seed: 47341, xp: 100, members, learned: ['counter'] },
      'R1',
      lineup,
      'go',
    )
    const base = openEncounter(input)
    const states: ReturnType<typeof observe>[] = []
    let record: BattleRecord
    try {
      do {
        states.push(observe(base))
      } while (base.tick())
      record = base.record()
    } finally {
      base.dispose()
    }
    const moments = record.moments.filter((m) => m.castId === 'R1/line/240')
    assert.deepEqual(
      moments.flatMap((m) => m.hits.map((h) => h.unit)),
      variant === 'A' ? ['ally/1', 'ally/0'] : variant === 'B' ? ['ally/1'] : [],
    )
    assert.deepEqual(
      moments.filter((m) => m.kind === 'interrupt').map((m) => [m.frame, m.by]),
      variant === 'C' ? [[270, 'ally/2']] : [],
    )
    if (variant !== 'A') assert.equal(record.end, 'won')
    const checkpoints = []
    for (const frame of [239, 269, 359]) {
      const run = restoreEncounter(input, frame)
      try {
        do {
          assert.deepEqual(observe(run), states[run.frame])
        } while (run.tick())
        assert.deepEqual(run.record(), record)
        checkpoints.push({ frame, ticksCompared: record.frame - frame + 1, result: 'equal' })
      } finally {
        run.dispose()
      }
    }
    const speeds = []
    for (const speed of [1, 2, 4]) {
      const run = openEncounter(input)
      try {
        while (!run.finished())
          for (let i = 0; i < speed; i++) {
            if (!run.tick()) break
            assert.deepEqual(observe(run), states[run.frame])
          }
        assert.deepEqual(run.record(), record)
        speeds.push({ speed, ticksCompared: run.frame, result: 'equal' })
      } finally {
        run.dispose()
      }
    }
    const positions = [240, 360].map((frame) => ({ frame, units: states[frame].party }))
    cases.push({
      variant,
      input: lineup,
      passive: members[2].passive,
      checkpoints,
      speeds,
      frame: record.frame,
      outcome: record.end,
      moments,
      positions,
    })
  }
  return { seed: 47341, level: 2, cases }
}

async function checks(phase: number) {
  const evidence = []
  for (const [seed, total, first, a, b] of [
    [47341, 8560, 1662, 338, 439],
    [47342, 5965, 1499, 303, 387],
  ]) {
    const raw = await readFile(
      new URL('./docs/fixtures/demo-' + seed + '.json', import.meta.url),
      'utf8',
    )
    const { log } = replay(JSON.parse(raw))
    const opening = log.turns[0]
    assert.deepEqual([opening.outcome, opening.frame, ...opening.damage], ['dusk', first, a, b])
    assert.equal(
      log.turns.reduce((n, t) => n + t.frame, 0),
      total,
    )
    evidence.push({ demo: seed, total })
  }
  if (phase >= 2) {
    const probe = compareFirstRaid()
    evidence.push({
      raid: 'R1',
      seed: probe.seed,
      cases: probe.cases.map(({ variant, frame, moments, checkpoints, speeds }) => ({
        variant,
        frame,
        checkpoints,
        speeds,
        contacts: moments.flatMap((m) => m.hits.map((h) => h.unit)),
        interruptedBy: moments.find((m) => m.kind === 'interrupt')?.by ?? null,
      })),
    })
  }
  for (const route of ['direct', 'complete'] as const) {
    const summary = await playCampaign(phase, route)
    assert.equal(summary.reports, phases[phase])
    assert.ok(summary.checked.length)
    evidence.push(summary)
  }
  assert.ok(evidence.length)
  console.log(JSON.stringify({ phase: 'P' + phase, evidence }, null, 2))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await checks(parsePhase(process.argv.slice(2)))
