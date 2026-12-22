import {
  AbilityRuntime,
  DefinitionRegistry,
  attributeSet,
  cast,
  effect,
  query,
  contribution,
  selectTargets,
  type Result,
  type AbilitySystem,
} from 'everlight-engine/gameplay'
import { stations, crew, potency } from './content'

export type Fighter = { id: number; skill: number; attack: number; hp: number }
export type Run = {
  stage: number
  team: Fighter[]
  tick: number
  casts: [number, number][]
  auto: boolean
  speed: number
}
function ok<T>(r: Result<T>) {
  if (r.status !== 'Succeeded') throw Error(JSON.stringify(r.failures))
  return r.value
}
const harmful = query({ op: 'Any', tags: ['Curse'] })
const status = ['가속', '보호', '치료', '침묵', '표식', '파쇄', '기습', '면역']
const attributes = ['Haste', 'Guard', 'Health', 'Silence', 'Mark', 'Break', 'Health', 'Clean']
function skill({ id, skill }: Fighter) {
  const value = potency(id, skill),
    duration = [3, 1.75, 0, value, 4, 5, 0, value][id]
  const mod = contribution('Buff' + id, attributes[id], id === 6 ? -value : value, {
    ...(duration ? { duration, grantedTags: ['State.' + status[id]] } : {}),
    ...(id === 7 ? { removeEffectsQuery: harmful, immunity: harmful } : {}),
  })
  return [
    mod,
    cast(
      'Skill' + id,
      { cooldown: 'Lock' },
      { op: 'commit', key: 'Use' },
      { op: 'apply', effect: 'Buff' + id, to: 'target' },
    ),
  ]
}
export function battle(save: Run) {
  const s = stations[save.stage],
    registry = new DefinitionRegistry()
  const limits = save.team
    .map((m) => m.hp)
    .concat(s.foes.map((_, i) => (s.foes.length === 1 ? s.hp : Math.round(s.hp * (i ? 0.33 : 0.67)))))
  for (const d of [
    ...limits.map((hp, i) =>
      attributeSet(
        'Stats' + i,
        { id: 'Health', base: hp, min: 0, max: hp },
        ...['Haste', 'Guard', 'Silence', 'Mark', 'Break', 'Clean', 'Weak'].map((id) => ({
          id,
          base: 0,
        })),
      ),
    ),
    effect('Lock', { duration: 4.5, grantedTags: ['Cooldown.Active'] }),
    contribution('Fog', 'Weak', 6, { assetTags: ['Curse'], grantedTags: ['State.약화'], duration: 4 }),
    ...save.team.flatMap(skill),
    contribution('Impact', 'Health', { kind: 'SetByCaller', tag: 'Hit.Amount' }),
  ])
    ok(registry.prepare(d))
  const gas = ok(AbilityRuntime.create(registry))
  const actors = limits.map((_, i) => ok(gas.createSystem(['Stats' + i])))
  const grants = save.team.map((m, i) => ok(actors[i].grant('Skill' + m.id, m.skill)))
  const hp = (a: AbilitySystem) => a.read('Health')
  let tick = 0
  const log: { tick: number; target: number; delta: number; action: string }[] = []
  function record(i: number, before: number, action: string) {
    log.push({ tick, target: i, delta: hp(actors[i]) - before, action })
  }
  function select(ally: boolean, priority: (a: AbilitySystem, i: number) => number = () => 0) {
    return selectTargets(
      gas,
      actors.map((actor, i) => ({
        actor,
        i,
        side: i < 3 ? 'crew' : 'foe',
        center: [i, 0, 0] as const,
        radius: 0.2,
        priority: priority(actor, i),
      })),
      {
        origin: [0, 0, 0],
        side: 'crew',
        relation: ally ? 'ally' : 'enemy',
        alive: 'Health',
        order: 'priority',
        radius: 20,
      },
    ).map((h) => h.body.i)
  }
  const warning = () =>
    tick % 20 >= 9 && tick % 20 < 16 && select(false).some((i) => !actors[i].read('Silence'))
  const cooldown = (i: number) =>
    actors[i].snapshot().effects.find((e) => e.definition === 'Lock')?.remaining ?? 0
  function use(i: number) {
    const { id, skill } = save.team[i],
      group = [0, 1, 7].includes(id)
    const targets = select(group || id === 2, (a, j) =>
      id === 2 ? -hp(a) : id === 4 || id === 6 ? j : -j,
    )
    if (!targets.length || !hp(actors[i]) || cooldown(i)) return false
    for (const [index, j] of targets.entries()) {
      const a = actors[j],
        before = hp(a)
      const r = index === 0 ? actors[i].tryActivate(grants[i], a) : a.apply('Buff' + id)
      if (r.status !== 'Succeeded') return false
      record(j, before, crew[id].skill + ' Lv.' + skill)
      if (!group && id !== 3) break
    }
    return true
  }
  function hit(j: number, amount: number, action: string) {
    const a = actors[j],
      before = hp(a)
    ok(a.apply('Impact', { setByCaller: { 'Hit.Amount': -Math.max(1, Math.round(amount)) } }))
    record(j, before, action)
  }
  function step() {
    tick++
    ok(gas.advance(0.25))
    if (tick % 2 === 0)
      for (const i of select(true)) {
        const a = actors[i],
          haste = Math.max(1, a.read('Haste'))
        if (tick % 4 !== 0 && haste === 1) continue
        const j = select(false, (b) => b.read('Mark'))[0]
        if (j === undefined) break
        const b = actors[j],
          damage = save.team[i].attack - a.read('Weak') - Math.max(0, s.armor - b.read('Break'))
        hit(j, damage * Math.max(1, haste / 2) * (1 + b.read('Mark') / 100), '기본 공격')
      }
    if (tick % 20 === 16 && select(false).some((i) => !actors[i].read('Silence'))) {
      for (const i of select(true)) {
        const a = actors[i]
        hit(i, s.hit * (1 - a.read('Guard') / 100), '광역 충격')
        if (s.curse && !a.read('Clean')) ok(a.apply('Fog'))
      }
    }
    if (tick % 8 === 0 && actors[4] && hp(actors[4]) && !actors[4].read('Silence')) {
      const target = select(true, (_, i) => i)[0]
      if (target !== undefined) hit(target, 10, '후열 사격')
    }
  }
  // Rebuild from a bounded chronological command journal. Auto decisions are recorded too.
  let cursor = 0
  for (;;) {
    while (save.casts[cursor]?.[0] === tick)
      if (!use(save.casts[cursor++][1])) throw Error('Invalid cast')
    if (tick === save.tick) break
    step()
  }
  if (cursor !== save.casts.length) throw Error('Invalid timeline')
  function trigger(i: number) {
    if (use(i)) {
      save.casts.push([tick, i])
      return true
    }
    return false
  }
  function advance() {
    if (save.auto)
      save.team.forEach(({ id }, i) => {
        if (id === 1 || id === 3) {
          if (warning() && tick % 20 === 13) trigger(i)
        } else if (id === 2) {
          if (select(true).some((j) => hp(actors[j]) < limits[j] * 0.8)) trigger(i)
        } else if (id !== 7 || tick % 20 === 16) trigger(i)
      })
    step()
    save.tick = tick
    return !select(false).length ? 'win' : !select(true).length || tick >= 120 ? 'loss' : undefined
  }
  return {
    advance,
    trigger,
    warning,
    cooldown,
    log,
    dispose: () => gas.dispose(),
    view: () =>
      actors.map((a, i) => ({
        i,
        max: limits[i],
        hp: hp(a),
        effects: a
          .snapshot()
          .effects.filter((e) => e.definition !== 'Lock')
          .map((e) => e.grantedTags[0]?.split('.')[1])
          .filter(Boolean),
        hit: log.findLast((h) => h.target === i && h.tick > tick - 3),
        cd: cooldown(i),
      })),
  }
}
