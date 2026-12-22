import { z } from 'zod'
import { compileGame, game, records, rows as r } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  gameplay,
  gameplayPorts,
  attributeSet,
  type GameplayContent,
  spells as s,
} from 'everlight-engine/gameplay'
import { compose, constant, lower, stage, state, type Module } from '../index.js'
import { pointAt } from '../path.js'
import { type Defense, type State, defenseSchema } from './model.js'
import { formations, travel, settlement, outcomes } from './travel.js'
import { simultaneousFire, targeting } from './combat.js'
import { orders } from './orders.js'

export type Loadout = { attacks: s.Ability[]; effects: s.Effect[]; action: s.Ability }
export function loadout(c: Defense, { attacks, effects, action }: Loadout): GameplayContent {
  const { base, economy: e, attributes: a } = c
  const types = Object.entries(c.towers)
  for (const [kind, t] of types)
    if (t.attack && !attacks.some((skill) => skill.id === t.attack))
      throw Error('Missing attack for ' + kind)
  for (const [kind, u] of Object.entries(c.units))
    if (u.onCast && !effects.some((f) => f.id === u.onCast!.effect))
      throw Error('Missing reaction for ' + kind)
  const buy = (id: string, cost: number) =>
    s.ability(id, s.commit('Buy', s.pay(s.cost(e.currency, cost))), s.cue(e.receipt))
  const purchases = types.flatMap(([name, t]) => [
    buy('Build.' + name, t.cost),
    buy('Upgrade.' + name, t.upgrade),
  ])
  const passive = types.filter(([, t]) => t.aura)
  const guns = types.filter(([, t]) => t.attack)
  const supports = [0, 1].flatMap((tier) => [
    ...passive.map(([, t]) =>
      s.effect(
        t.aura!.effect + '.T' + tier,
        s.permanent(),
        s.grantTag(a.auraTag),
        s.change('Power', t.power[tier]),
        s.change('Reach', t.aura!.range[tier]),
      ),
    ),
    ...guns.map(([name, t]) =>
      s.effect(
        'Reload.' + name + '.T' + tier,
        s.duration(s.seconds(t.delay[tier])),
        s.change('Busy', 1),
      ),
    ),
  ])
  return {
    ...s.catalog(
      s.impact,
      ...attacks,
      attributeSet(
        base.attributes,
        { id: 'Health', base: base.health, min: 0, max: base.health },
        { id: e.energy, base: e.initial, min: 0, max: e.capacity },
        { id: e.currency, base: e.balance, min: 0 },
      ),
      attributeSet(a.route, { id: a.velocity, base: 1 }),
      attributeSet(a.unit, { id: 'Health', base: 1, min: 0 }, { id: a.armor, base: 0, min: 0 }),
      attributeSet(
        'Defense',
        { id: 'Power', base: 0, min: 0 },
        { id: 'Reach', base: 0, min: 0 },
        { id: 'Busy', base: 0, min: 0 },
      ),
      ...effects,
      ...supports,
      action,
      ...purchases,
    ),
    actors: [
      {
        id: base.id,
        attributes: [base.attributes],
        grants: [action.id, s.impact.id, ...purchases.map((p) => p.id)],
      },
      ...Object.keys(c.routes).map((id) => ({ id, attributes: [a.route] })),
    ],
  }
}

export function scenario(c: Defense) {
  return compose(
    constant('base', c.base.position),
    constant('routes', c.routes),
    constant('units', c.units),
    constant('sites', c.sites),
    constant('towers', c.towers),
    constant('permanent', [c.base.id, ...Object.keys(c.routes)]),
    stage('initialize', 'Seed', r.set('seed', r.read('seed'))),
    orders(c),
    formations(c),
    travel(c),
    targeting(c),
    settlement(c, 'OngoingDeaths'),
    simultaneousFire(c),
    settlement(c, 'VolleyDeaths'),
    outcomes(c),
  )
}

function storage<C extends Defense>(c: C) {
  const k = c.keys
  const identity = z.int().positive(),
    count = z.int().nonnegative()
  const lane = z.enum(Object.keys(c.routes)),
    kind = z.enum(Object.keys(c.towers)),
    species = z.enum(Object.keys(c.units))
  const spot = count.max(c.sites.length - 1)
  const unit = z.strictObject({ id: identity, lane, d: z.number().nonnegative(), [k.species]: species })
  const post = z.strictObject({
    id: identity,
    spot,
    kind,
    tier: z.union([z.literal(0), z.literal(1)]),
    priority: z.enum(['near', 'strong']),
    tally: count,
  })
  const order = z.discriminatedUnion('op', [
    z.strictObject({ lane, op: z.literal(k.cast) }),
    z.strictObject({ spot, kind, op: z.literal('build') }),
    z.strictObject({ spot, id: identity, op: z.enum(['priority', 'upgrade', 'sell']) }),
  ])
  const seed = z
    .int()
    .positive()
    .max(c.limits?.seed ?? Number.MAX_SAFE_INTEGER)
  const schema = z.strictObject({
    seed,
    phase: z.enum(['plan', k.running, 'paused', 'victory', 'loss']),
    [k.wave]: count.max(c.waves.length - 1),
    departure: count,
    sent: count,
    [k.units]: z.array(unit).max(c.limits?.units ?? Math.max(...c.waves.map((w) => w.entries.length))),
    towers: z.array(post).max(c.sites.length),
    kills: count,
    escaped: count,
    [k.uses]: count,
    lastBreach: species.nullable(),
  })
  const store = records<State<C>>(c.id, 1, {
    parse(raw) {
      const checked = schema.parse(raw) as unknown as State<C>
      const members = checked[k.units as C['keys']['units']] as { id: number }[]
      const all = [...members, ...checked.towers]
      if (
        new Set(all.map((t) => t.id)).size !== all.length ||
        new Set(checked.towers.map((t) => t.spot)).size !== checked.towers.length
      )
        throw Error('Duplicate owner or site')
      return checked
    },
  })
  const values = {
    phase: 'plan',
    seed: seed.parse(c.seed),
    [k.wave]: 0,
    departure: 0,
    sent: 0,
    kills: 0,
    escaped: 0,
    [k.uses]: 0,
    lastBreach: null,
    [k.units]: [],
    towers: [],
  } as unknown as State<C>
  return { store, values, order, seed }
}

export function defense<C extends Defense>(source: C, skills: Loadout, parts?: Module) {
  const c = defenseSchema.parse(source) as C
  const { store, values, order, seed } = storage(c)
  const abilities = AbilityRuntime.processor()
  const book = r.rules(store, {
    ...gameplayPorts(abilities),
    pointAt: r.port('query', {}, 2, () => pointAt),
    parseOrder: r.port('query', {}, 1, () => (input: unknown) => order.safeParse(input).data),
  })
  const module = parts ?? scenario(c)
  const program = lower(module, { interval: c.interval, active: r.eq(state('phase'), c.keys.running) })
  const rules = loadout(c, skills)
  const options = { processors: [abilities, book] }
  const compile = (content: GameplayContent = rules, world = program) =>
    compileGame(game(gameplay(content), book.declare(values, world)), options)
  const plan = compile()
  return { config: c, seed, abilities, book, module, program, rules, options, compile, plan }
}
