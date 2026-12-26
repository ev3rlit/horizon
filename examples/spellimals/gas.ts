import { compileGame } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  type AbilitySystem,
  type Result,
} from 'everlight-engine/gameplay'
import * as s from 'everlight-engine/gameplay/spells'

export function take<T>(result: Result<T>) {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    throw Error('Gameplay action failed (' + result.status + ')', { cause: result })
  return result.value
}

export const progression = {
  cardOfferCount: { base: 3, max: 10 },
  cardPickCount: { base: 1, max: 4 },
  cardRerollCount: { base: 0, max: 3 },
  unitCapacity: { base: 50, max: 50 },
}
export type Rule = keyof typeof progression
export type Rules = Record<Rule, number>
const names = Object.keys(progression) as Rule[]
const choices = attributeSet('Choices', ...names.map((id) => ({ id, ...progression[id], min: 0 })))
const gains = names.map((id) => s.effect('Grow.' + id, s.callerChange(id, 'Growth', { minimum: 1 })))
const abilities = AbilityRuntime.processor()
const draftPlan = compileGame(
  gameplay({
    ...s.catalog(choices, ...gains),
    actors: [{ id: 'Council', attributes: [choices.id] }],
  }),
  { processors: [abilities] },
)

export function grow(previous?: Rules, changes: readonly { key: Rule; amount: number }[] = []): Rules {
  const run = draftPlan.create()
  try {
    const council = run.processor(abilities).actor('Council')
    if (previous) for (const id of names) take(council.setBase(id, previous[id]))
    for (const { key, amount } of changes)
      take(council.apply('Grow.' + key, { setByCaller: { Growth: amount } }))
    return Object.fromEntries(names.map((key) => [key, council.read(key)])) as Rules
  } finally {
    run.dispose()
  }
}

export const hz = 60
export const castCost = 8
export const castIntervals = [132, 126, 120, 114, 108, 102, 96, 90, 84, 78]
export const timed = (id: string, time: number, ...effects: s.EffectPart[]) =>
  s.effect(
    id,
    s.duration(s.seconds(time)),
    s.grantTag(id),
    s.stack({ by: 'target', maximum: 1, overflow: 'Refresh' }),
    ...effects,
  )
const chilled = timed('State.Chill', 1.6, s.change('Pace', -16))
const exposed = timed('State.Exposed', 2.4, s.change('Resist', -18))
const charged = timed('State.Charge', 1.8)
const vitality = s.effect('Flow', s.permanent(), s.every(s.seconds(0.5), s.change('Mana', 3)))
const trickle = s.effect('Trickle', s.permanent(), s.every(s.seconds(0.5), s.change('Mana', 1)))
const supply = s.effect('Supply', s.callerChange('Mana', 'Amount'))
const restore = s.effect('Mend', s.callerChange('Health', 'Heal', { minimum: 0 }))
const ward = s.effect('WardShift', s.callerChange('Ward', 'Amount'))
const guard = s.effect('Guard', s.callerChange('Barrier', 'Shield'))
const tiers = [...castIntervals, ...castIntervals.map((n) => n / 2), ...castIntervals.map((n) => n * 2)]
const casts = tiers.map((frames, index) =>
  s.ability(
    'Cast.Tier' + index,
    s.commit('Weave', s.pay(s.mana(castCost)), {
      cooldown: s.effect(
        'Rest.Tier' + index,
        s.duration(s.seconds(Number((frames / hz).toFixed(6)))),
        s.grantTag('Rest'),
      ),
    }),
    s.cue('Spell.Cast'),
  ),
)
const stats = attributeSet(
  'Mage',
  { id: 'Maximum', base: 100, min: 1 },
  { id: 'Health', base: 100, min: 0, maximumAttribute: 'Maximum' },
  { id: 'Reservoir', base: 40, min: 1 },
  { id: 'Mana', base: 40, min: 0, maximumAttribute: 'Reservoir' },
  { id: 'Power', base: 10, min: 1 },
  { id: 'Pace', base: 40, min: 1 },
  { id: 'Resist', base: 0, min: -30, max: 60 },
  { id: 'WardLimit', base: 0, min: 0 },
  { id: 'Ward', base: 0, min: 0, maximumAttribute: 'WardLimit' },
  { id: 'Barrier', base: 0, min: 0, max: 45 },
)
export const arc = s.chain(s.impact, {
  reach: 215,
  jump: 175,
  hitsByLevel: [1, 2, 3, 4],
  alive: 'Health',
  amplify: { tag: 'State.Chill', multiplier: 1.5 },
})

export const arena = gameplay({
  ...s.catalog(
    stats,
    s.impact,
    chilled,
    exposed,
    charged,
    vitality,
    trickle,
    supply,
    restore,
    ward,
    guard,
    ...casts,
  ),
  scheduling: 'deadlines',
  random: 'simulation',
})
export const arenaPlan = compileGame(arena, { processors: [abilities] })

export type Attributes = {
  health: number
  mana: number
  power: number
  pace: number
  resist: number
  haste: number
}
export function openWorld(seed: number) {
  const run = arenaPlan.create({ seed })
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    run.dispose()
  }
  const api = (() => {
    try {
      return run.processor(abilities)
    } catch (error) {
      dispose()
      throw error
    }
  })()
  function enlist(
    a: Attributes,
    side: string,
    element: string,
    regen: 'normal' | 'slow' | 'none' = 'normal',
    rest = castIntervals[a.haste],
    wardLimit = 0,
  ) {
    const actor = take(api.createSystem([stats.id]))
    for (const [attribute, value] of Object.entries({
      Maximum: a.health,
      Health: a.health,
      WardLimit: wardLimit,
      Ward: wardLimit,
      Reservoir: a.mana,
      Mana: a.mana,
      Power: a.power,
      Pace: a.pace,
      Resist: a.resist,
    }))
      take(actor.setBase(attribute, value))
    take(actor.addTag('Team.' + side))
    take(actor.addTag('Element.' + element))
    if (regen !== 'none') take(actor.apply(regen === 'slow' ? trickle.id : vitality.id))
    function mana(amount: number) {
      if (amount) take(actor.apply(supply.id, { setByCaller: { Amount: amount } }))
    }
    function shift(receiver: AbilitySystem, n: number) {
      if (n) take(receiver.apply(ward.id, { setByCaller: { Amount: n } }))
    }
    const castGrant = take(actor.grant(casts[tiers.indexOf(rest)].id))
    const hitGrant = take(actor.grant(s.impact.id))
    return {
      actor,
      mana,
      ward: (n: number) => shift(actor, n),
      life: (n: number) => take(actor.setBase('Health', n)),
      ready: (cost = castCost) => !actor.readTagCount('Rest') && actor.read('Mana') >= cost,
      cast: (cost = castCost) => {
        if (cost === 0) return
        take(actor.tryActivate(castGrant))
        mana(castCost - cost)
      },
      strike(receiver: AbilitySystem, amount: number, node: number) {
        const before = receiver.read('Health')
        const absorbed = Math.min(amount, receiver.read('Barrier'))
        if (absorbed) take(receiver.apply(guard.id, { setByCaller: { Shield: -absorbed } }))
        const personal = Math.min(amount - absorbed, receiver.read('Ward'))
        shift(receiver, -personal)
        if (amount > absorbed + personal)
          take(
            actor.tryActivate(hitGrant, receiver, {
              setByCaller: { 'Impact.Change': absorbed + personal - amount },
              combat: { sourceObject: 'Node.' + node },
            }),
          )
        return before - receiver.read('Health')
      },
      heal(receiver: AbilitySystem, amount: number) {
        const before = receiver.read('Health')
        if (before > 0 && amount > 0)
          take(receiver.apply(restore.id, { source: actor, setByCaller: { Heal: amount } }))
        return receiver.read('Health') - before
      },
      guard: (amount: number) => take(actor.apply(guard.id, { setByCaller: { Shield: amount } })),
      mark: (target: AbilitySystem, tag: 'State.Chill' | 'State.Exposed' | 'State.Charge') =>
        take(target.apply(tag, { source: actor })),
    }
  }
  return {
    api,
    enlist,
    advance: (frame: number) => run.advanceToTick(Math.round((frame * 1e6) / hz)),
    dispose,
  }
}
export type Body = ReturnType<ReturnType<typeof openWorld>['enlist']>
