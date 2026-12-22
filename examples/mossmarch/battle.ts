import { chainHits } from 'everlight-engine/gameplay/spells'
import type { AbilitySystem, Result } from 'everlight-engine/gameplay'
import {
  across,
  capacity,
  chapterType,
  combat,
  command,
  field,
  Harvest,
  hz,
  lanes,
  Lightning,
  Muster,
  opponent,
  Orchard,
  patrol,
  plan,
  Rally,
  rallyPrice,
  ranks,
  rest,
  road,
  Salvo,
  seconds,
  seedType,
  Shot,
  sides,
  stepTicks,
  tower,
  Wind,
  type Command,
  type Lane,
  type Role,
  type Side,
  type Unit,
} from './company'
import { gate, place, timetable, type Place } from './roads'

export type Moment =
  | { kind: 'arrive'; side: Side; role: Role; at: Place; id: number; free: boolean }
  | { kind: 'signal'; paths: { id: number; from: Place; to: Place }[] }
  | { kind: 'bridge'; side: Side; lane: Lane }
  | { kind: 'fall'; side: Side; at: Place; id: number; role: Role }
  | {
      kind: 'hit'
      side: Side
      role: Role | 'tower'
      id: number
      victim: number
      from: Place
      to: Place
      damage: number
      gate: boolean
      boosted: boolean
    }
  | { kind: 'end'; outcome: 'won' | 'lost' | 'draw' }

function take<T>(result: Result<T>) {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    throw new Error(JSON.stringify(result))
  return result.value
}
function grant(actor: AbilitySystem, id: string) {
  const handle = actor.readGrants({ definition: id })[0]
  if (!handle) throw new Error('Missing grant ' + id)
  return handle
}

export function march(seed = 41, chapter = 0) {
  const stage = chapterType.parse(chapter)
  return connect(plan.create({ seed: seedType.parse(seed) }), stage)
}
export function restore(snapshot: unknown) {
  return connect(plan.restore(snapshot))
}
function connect(run: ReturnType<typeof plan.create>, chapter?: number) {
  const api = run.processor(combat),
    state = run.processor(field)
  const forts = { blue: api.actor('blue'), red: api.actor('red') }
  const events: Moment[] = []
  const frame = () => run.tick / stepTicks
  const terminal = () => state.phase === 'won' || state.phase === 'lost' || state.phase === 'draw'
  const actor = (id: number) => {
    const owner = api.resolveSystem(id)
    if (!owner) throw Error('Missing company member ' + id)
    return owner
  }
  const gold = (side: Side = 'blue') => forts[side].read('Acorn')
  const life = (side: Side) => forts[side].read('Health')
  const units = (side: Side, lane?: Lane) =>
    state.units.filter((u) => u.side === side && (!lane || u.lane === lane))
  const health = (unit: Unit) => actor(unit.id).read('Health')
  const remaining = (tag: string, name: string) => {
    const fort = forts.blue
    return fort.readTagCount(tag)
      ? (fort.snapshot().effects.find((e) => e.definition === name)?.remaining ?? 0)
      : 0
  }
  function deploy(side: Side, lane: Lane, role: Role, distance = 0, free = false) {
    const member = take(api.createSystem(['Company.' + role]))
    take(member.grant(Shot[role].id))
    take(member.addTag('Company.' + side))
    const unit = { side, lane, role, id: member.id, distance, windup: null }
    state.units.push(unit)
    if (!distance) events.push({ kind: 'arrive', side, role, at: place(unit), id: unit.id, free })
  }

  if (chapter !== undefined) {
    state.seed = run.initialSeed
    state.chapter = chapter
    for (const side of sides) {
      take(forts[side].apply(Orchard.id))
      for (const lane of lanes) deploy(side, lane, 'guard', 245)
      deploy(side, side === 'blue' ? 'left' : 'right', 'archer', 145)
    }
  }
  const raids = timetable(state.seed, state.chapter)
  const nextRaid = () => raids[state.raiders] as (typeof raids)[number] | undefined

  function canHire(side: Side, role: Role) {
    if (units(side).length >= capacity) return '부대가 가득 찼어요'
    if (forts[side].readTagCount('Cooldown.Muster')) return '성문을 여는 중이에요'
    const missing = ranks[role].price - gold(side)
    if (missing > 0) return '도토리 ' + missing + '개가 더 필요해요'
  }
  function recruit(side: Side, lane: Lane, role: Role) {
    const fort = forts[side]
    take(fort.tryActivate(grant(fort, Muster[role].id)))
    deploy(side, lane, role)
  }
  function canRally(lane: Lane) {
    if (state.phase === 'ready') return '먼저 병사를 보내세요'
    if (forts.blue.readTagCount('Cooldown.Rally')) return '바람을 모으고 있어요'
    if (gold() < rallyPrice) return '도토리가 필요해요'
    if (!units('blue', across(lane)).length) return '반대편에 부대가 없어요'
  }

  function gather(lane: Lane) {
    const paths: Extract<Moment, { kind: 'signal' }>['paths'] = []
    take(forts.blue.tryActivate(grant(forts.blue, Rally.id)))
    // A crossing may retreat to a contested front, never teleport past it.
    const front = road - Math.max(0, ...units('red', lane).map((e) => e.distance)) - 55
    for (const u of units('blue', across(lane))) {
      const from = place(u)
      u.distance = Math.min(front, u.distance)
      u.lane = lane
      u.windup = null
      take(actor(u.id).apply(Wind.id, { source: forts.blue }))
      paths.push({ id: u.id, from, to: place(u) })
    }
    clearTargets()
    events.push({ kind: 'signal', paths })
    state.rallies++
    state.spent += rallyPrice
  }
  function order(raw: Command) {
    const parsed = command.safeParse(raw)
    if (!parsed.success || (state.phase !== 'battle' && state.phase !== 'ready')) return false
    const o = parsed.data
    if (o.revision !== state.revision) return false
    if (o.op === 'flag' && o.lane === state.flag) return false
    if (o.op === 'send') {
      if (canHire('blue', o.role)) return false
      recruit('blue', o.lane, o.role)
      state.spent += ranks[o.role].price
      state.phase = 'battle'
    }
    if (o.op === 'rally') {
      if (canRally(o.lane)) return false
      gather(o.lane)
    }
    state.flag = o.lane
    state.revision++
    return true
  }
  function start() {
    if (state.phase !== 'ready') return false
    state.phase = 'battle'
    return true
  }
  function pause() {
    if (state.phase === 'battle') state.phase = 'paused'
    else if (state.phase === 'paused') state.phase = 'battle'
    else return false
    return true
  }
  function produce() {
    const raid = nextRaid()
    if (raid && raid.frame <= frame() && !canHire('red', raid.role)) {
      recruit('red', raid.lane, raid.role)
      state.raiders++
    }
    if (frame() % (hz * patrol) === 0) {
      for (const side of sides)
        if (units(side).length < capacity)
          deploy(side, side === 'blue' ? state.flag : (nextRaid()?.lane ?? 'right'), 'guard', 0, true)
    }
  }
  function claim(side: Side, lane: Lane) {
    const old = state.bridges[lane]
    if (old === side) return
    if (old) take(forts[old].removeEffects({ definition: Harvest[lane].id }))
    take(forts[side].apply(Harvest[lane].id))
    state.bridges[lane] = side
    events.push({ kind: 'bridge', side, lane })
  }
  const inLane = (u: Unit, id: number) =>
    state.units.find((e) => e.id === id && e.side !== u.side && e.lane === u.lane)
  function clearTargets() {
    for (const u of state.units)
      if (u.windup && u.windup.target !== forts[opponent(u.side)].id && !inLane(u, u.windup.target))
        u.windup = null
  }
  // Both sides move against the same front. Infantry and ranged ranks each
  // march two abreast. Their queues may pass, never the opposing line.
  function advance() {
    for (const lane of lanes) {
      const line = (side: Side) =>
        units(side, lane).sort((a, b) => b.distance - a.distance || a.id - b.id)
      const groups = { blue: line('blue'), red: line('red') }
      const front = { blue: groups.blue[0]?.distance ?? 0, red: groups.red[0]?.distance ?? 0 }
      for (const side of sides) {
        const rows: [number[], number[]] = [[], []]
        const barrier = road - front[opponent(side)]
        for (const u of groups[side]) {
          const reach = ranks[u.role].reach
          const row = rows[Number(reach > 100)]
          const space = row.length < 2 ? road : row[row.length - 2] - 56
          if (!u.windup) {
            const stop = Math.min(space, barrier - reach)
            u.distance += Math.max(0, Math.min(stop - u.distance, actor(u.id).read('Pace') / hz))
          }
          row.push(u.distance)
        }
        if (groups[side].some((u) => u.distance >= road / 2)) claim(side, lane)
      }
    }
  }
  type ShotPlan = {
    source: AbilitySystem
    side: Side
    role: Role | 'tower'
    from: Place
    target: Unit | undefined
    damage: number
    boosted: boolean
  }
  function prepare() {
    const shots: ShotPlan[] = []
    for (const u of state.units) {
      const source = actor(u.id)
      if (source.readTagCount('March.Rest')) continue
      const rank = ranks[u.role]
      if (!u.windup) {
        let enemy: Unit | undefined
        for (const e of state.units)
          if (e.side !== u.side && e.lane === u.lane && (!enemy || enemy.distance < e.distance))
            enemy = e
        if (road - u.distance - (enemy?.distance ?? 0) <= rank.reach)
          u.windup = { target: enemy?.id ?? forts[opponent(u.side)].id, release: frame() + rank.windup }
        continue
      }
      if (u.windup.release > frame()) continue
      const target = inLane(u, u.windup.target)
      const gateShot = u.windup.target === forts[opponent(u.side)].id
      u.windup = null
      if (!target && !gateShot) continue
      take(source.apply(rest(u.role)))
      const power = source.read('Power')
      const shot = { source, side: u.side, role: u.role }
      if (target && u.role === 'mage') {
        const formation = [target, ...units(target.side, u.lane).filter((e) => e !== target)].map(
          (unit) => ({
            unit,
            actor: actor(unit.id),
            center: [unit.distance, 0, 0] as const,
          }),
        )
        let from = place(u),
          n = 0
        for (const hit of chainHits(Lightning, api, 1, [target.distance, 0, 0], formation)) {
          const damage = Math.round(power * hit.multiplier * [1, 0.75, 0.5][n++])
          shots.push({ ...shot, from, target: hit.target.unit, damage, boosted: hit.multiplier > 1 })
          from = place(hit.target.unit)
        }
      } else {
        shots.push({
          ...shot,
          from: place(u),
          target,
          damage: power * (gateShot && u.role === 'bear' ? 3 : 1),
          boosted: false,
        })
      }
    }
    for (const side of sides) {
      const source = forts[side]
      if (source.readTagCount('Cooldown.Tower')) continue
      const enemy = units(opponent(side)).sort((a, b) => b.distance - a.distance || a.id - b.id)[0]
      if (enemy && enemy.distance >= road - tower.reach)
        shots.push({
          source,
          role: 'tower',
          side,
          from: gate(side, enemy.lane),
          target: enemy,
          damage: tower.power,
          boosted: false,
        })
    }
    return shots
  }

  // Reserve all shots before dealing damage. A lethal hit cannot erase a
  // simultaneous retaliation. Each body is removed once, after settlement.
  function resolve({ source, role, side, from, target, damage, boosted }: ShotPlan) {
    const receiver = target ? actor(target.id) : forts[opponent(side)]
    const to = target ? place(target) : gate(opponent(side), from.lane)
    const amount = Math.max(1, damage - (target ? ranks[target.role].armor : 0))
    const before = receiver.read('Health')
    const spell = role === 'tower' ? Salvo : Shot[role]
    take(
      source.tryActivate(grant(source, spell.id), receiver, {
        setByCaller: { 'Impact.Change': -amount },
        combat: {
          sourceObject: role,
          origin: [Number(from.lane === 'right'), 0, from.at],
          hit: { targetId: receiver.id, point: [Number(to.lane === 'right'), 0, to.at] },
        },
      }),
    )
    const applied = before - receiver.read('Health')
    if (applied > 0)
      events.push({
        kind: 'hit',
        side,
        role,
        id: source.id,
        victim: receiver.id,
        from,
        to,
        damage: applied,
        gate: !target,
        boosted,
      })
  }
  function settle() {
    state.units = state.units.filter((u) => {
      if (health(u) > 0) return true
      events.push({ kind: 'fall', side: u.side, at: place(u), role: u.role, id: u.id })
      take(actor(u.id).dispose())
      if (u.side === 'red') state.defeated++
      else state.fallen++
      return false
    })
    clearTargets()
  }
  function verdict() {
    const diff = life('blue') - life('red')
    if (life('blue') > 0 && life('red') > 0 && frame() < hz * seconds) return
    const result: 'draw' | 'won' | 'lost' = diff === 0 ? 'draw' : diff > 0 ? 'won' : 'lost'
    return result
  }
  function tick() {
    if (state.phase !== 'battle') return false
    run.advanceToTick(run.tick + stepTicks)
    produce()
    advance()
    const shots = prepare()
    if (shots.length) {
      for (const shot of shots) resolve(shot)
      settle()
    }
    const outcome = verdict()
    if (outcome) {
      state.phase = outcome
      events.push({ kind: 'end', outcome })
    }
    return true
  }
  function verify() {
    if (
      run.tick % stepTicks !== 0 ||
      frame() > hz * seconds ||
      state.seed !== run.initialSeed ||
      (state.phase === 'ready' && frame() !== 0) ||
      state.rallies > state.revision ||
      state.spent < state.rallies * rallyPrice ||
      state.raiders > raids.length ||
      (state.raiders > 0 && raids[state.raiders - 1].frame > frame()) ||
      api.resources().owners !== state.units.length + 2 ||
      verdict() !== (terminal() ? state.phase : undefined)
    )
      throw Error('Invalid battle clock or outcome')
    for (const side of sides) {
      if (units(side).length > capacity) throw Error('Invalid formation size')
      if (forts[side].snapshot().effects.filter((e) => e.definition === Orchard.id).length !== 1)
        throw Error('Missing orchard')
      for (const lane of lanes)
        if (Boolean(forts[side].readTagCount('Bridge.' + lane)) !== (state.bridges[lane] === side))
          throw Error('Wrong bridge owner')
    }
    for (const lane of lanes) {
      const front = (side: Side) => Math.max(0, ...units(side, lane).map((u) => u.distance))
      if (front('blue') + front('red') > road - 50) throw Error('Crossed battle lines')
    }
    for (const u of state.units) {
      const a = actor(u.id)
      if (
        a === forts.red ||
        a === forts.blue ||
        a.readTagCount('Company.' + u.side) !== 1 ||
        health(u) <= 0 ||
        a.snapshot().attributes.Health.max !== ranks[u.role].hp ||
        a.readGrants({ definition: Shot[u.role].id }).length !== 1
      )
        throw Error('Invalid company member')
      if (
        u.windup &&
        (u.windup.release <= frame() ||
          u.windup.release > frame() + ranks[u.role].windup ||
          a.readTagCount('March.Rest') ||
          (u.windup.target !== forts[opponent(u.side)].id && !inLane(u, u.windup.target)))
      )
        throw Error('Invalid windup')
    }
  }
  try {
    verify()
  } catch (error) {
    run.dispose()
    throw error
  }
  return {
    run,
    api,
    state,
    forts,
    events,
    frame,
    actor,
    life,
    health,
    units,
    gold,
    canHire,
    canRally,
    order,
    start,
    pause,
    tick,
    terminal,
    nextRaid,
    rallyCooldown: () => remaining('Cooldown.Rally', 'Signal.Rest'),
    send: (role: Role, lane = state.flag) => order({ op: 'send', role, lane, revision: state.revision }),
    flag: (lane: Lane) => order({ op: 'flag', lane, revision: state.revision }),
    rally: (lane = state.flag) => order({ op: 'rally', lane, revision: state.revision }),
  }
}
export type Battle = ReturnType<typeof march>
