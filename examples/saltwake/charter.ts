import { artilleryViews } from './artillery'
import { clock, manifest, voyageViews } from './voyage'
import { commands, guards, decisionViews } from './decisions'
import { z } from 'zod'
import { compileGame, game, records, rows } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  gameplayPorts,
  type GameplayContent,
} from 'everlight-engine/gameplay'
import * as s from 'everlight-engine/gameplay/spells'
import { lanes, reefs, channels, beacon, pointAt } from './chart'
import { buildings, hulls, emplacements, lensRange, bellPrice, returnSeconds, watches } from './fleets'

const identity = z.int().positive()
const ship = z.strictObject({
  id: identity,
  lane: z.enum(lanes),
  d: z.number().nonnegative(),
  hull: z.enum(['skiff', 'kite', 'iron', 'shoal', 'whale']),
})
const post = z.strictObject({
  id: identity,
  spot: z
    .int()
    .min(0)
    .max(reefs.length - 1),
  kind: z.enum(buildings),
  tier: z.union([z.literal(0), z.literal(1)]),
  priority: z.enum(['near', 'strong']),
  tally: z.int().nonnegative(),
})
export const voyageSeed = z.int().positive().max(999999)
export const orders = z.discriminatedUnion('op', [
  ship.pick({ lane: true }).extend({ op: z.literal('ring') }),
  post.pick({ spot: true, kind: true }).extend({ op: z.literal('build') }),
  post.pick({ spot: true, id: true }).extend({ op: z.enum(['priority', 'upgrade', 'sell']) }),
])
export type Order = z.infer<typeof orders>
export type Ship = z.infer<typeof ship>
export type Tower = z.infer<typeof post>
const storage = records(
  'Harbor',
  1,
  z
    .strictObject({
      seed: voyageSeed,
      phase: z.enum(['plan', 'sailing', 'paused', 'victory', 'loss']),
      watch: z
        .int()
        .min(0)
        .max(watches.length - 1),
      departure: z.int().nonnegative(),
      sent: z.int().nonnegative(),
      fleet: z.array(ship).max(256),
      towers: z.array(post).max(reefs.length),
      kills: z.int().nonnegative(),
      escaped: z.int().nonnegative(),
      bells: z.int().nonnegative(),
      lastBreach: z.enum(['skiff', 'kite', 'iron', 'shoal', 'whale']).nullable(),
    })
    .refine(
      (s) =>
        new Set(s.towers.map((t) => t.spot)).size === s.towers.length &&
        new Set([...s.fleet, ...s.towers].map((t) => t.id)).size === s.fleet.length + s.towers.length,
    ),
)
export const abilities = AbilityRuntime.processor()
const refresh = s.stack({ by: 'target', maximum: 1, overflow: 'Refresh' })
const Split = s.effect(
  'Split',
  s.duration(s.seconds(3)),
  s.change('Plate', -4),
  s.grantTag('Hull.Sundered'),
  refresh,
)
const Cinder = s.effect(
  'Cinder',
  s.duration(s.seconds(2)),
  s.every(s.milliseconds(500), s.damage(3)),
  s.stack({ by: s.source, maximum: 1, overflow: 'Refresh', periodReset: 'Never' }),
  s.grantTag('Deck.Burning'),
  s.cue('Deck.Sparks'),
)
export const Pierce = s.compose(s.impact, 'Pierce', s.append(s.apply(s.target(), Split)))
export const Ignite = s.compose(s.impact, 'Ignite', s.append(s.apply(s.target(), Cinder)))

export const Return = s.effect(
  'Return',
  s.duration(s.seconds(returnSeconds)),
  s.change('Flow', -2.35),
  s.grantTag('Tide.Returning'),
  s.cue('Tide.Crest'),
)
const Rest = s.effect('Rest', s.duration(s.seconds(4)), s.grantTag('Cooldown.Bell'))
export const Exposed = s.effect(
  'Exposed',
  s.duration(s.seconds(4)),
  s.change('Plate', -14),
  refresh,
  s.grantTag('Crown.Broken'),
  s.cue('Crown.Break'),
)
export const Ring = s.ability(
  'Ring',
  s.commit('Sound', s.pay(s.cost('Echo', bellPrice)), { cooldown: Rest }),
  s.apply(s.target(), Return),
)

const trade = (id: string, silver: number) =>
  s.ability(id, s.commit('Buy', s.pay(s.cost('Silver', silver))), s.cue('Harbor.Paid'))
const trades = buildings.flatMap((k) => [
  trade('Build.' + k, emplacements[k].cost),
  trade('Upgrade.' + k, emplacements[k].upgrade),
])
const defenses = [0, 1].flatMap((tier) => [
  s.effect(
    'Focus.T' + tier,
    s.permanent(),
    s.grantTag('Lens.Active'),
    s.change('Power', emplacements.lens.power[tier]),
    s.change('Reach', lensRange[tier]),
  ),
  ...(['bolt', 'fire'] as const).map((k) =>
    s.effect(
      'Reload.' + k + '.T' + tier,
      s.duration(s.seconds(emplacements[k].delay[tier])),
      s.change('Busy', 1),
    ),
  ),
])
export const rules: GameplayContent = {
  ...s.catalog(
    s.impact,
    Pierce,
    Ignite,
    attributeSet(
      'Lantern',
      { id: 'Health', base: 8, min: 0, max: 8 },
      { id: 'Echo', base: 3, min: 0, max: 6 },
      { id: 'Silver', base: 98, min: 0 },
    ),
    attributeSet('Current', { id: 'Flow', base: 1 }),
    attributeSet('Hull', { id: 'Health', base: 1, min: 0 }, { id: 'Plate', base: 0, min: 0 }),
    attributeSet(
      'Defense',
      { id: 'Power', base: 0, min: 0 },
      { id: 'Reach', base: 0, min: 0 },
      { id: 'Busy', base: 0 },
    ),
    Return,
    Rest,
    Split,
    Exposed,
    Cinder,
    ...defenses,
    Ring,
    ...trades,
  ),
  actors: [
    {
      id: 'Beacon',
      attributes: ['Lantern'],
      grants: [Ring.id, s.impact.id, ...trades.map((t) => t.id)],
    },
    { id: 'north', attributes: ['Current'] },
    { id: 'south', attributes: ['Current'] },
  ],
}
export const book = rows.rules(storage, {
  ...gameplayPorts(abilities),
  pointAt: rows.port('query', {}, 2, () => pointAt),
  parseOrder: rows.port('query', {}, 1, () => (input: unknown) => orders.safeParse(input).data),
})
export const program: rows.Program = {
  data: {
    hulls,
    emplacements,
    reefs,
    beacon,
    channels: Object.fromEntries(
      lanes.map((lane) => {
        const { length, points, lengths } = channels[lane]
        return [lane, { length, points, lengths }]
      }),
    ),
    entries: watches.map((w) => w.entries),
    gaps: [0.9, 1, 1.1],
    permanent: ['Beacon', ...lanes],
    bellSlot: 0,
    exposed: Exposed.id,
    pierce: Pierce.id,
    ignite: Ignite.id,
  },
  views: { ...decisionViews, ...artilleryViews, ...voyageViews },
  invariant: manifest,
  clock,
  guards,
  commands,
  initialize: [rows.set('seed', rows.read('seed'))],
}
export const options = { processors: [abilities, book] }
export function compileHarbor(content: GameplayContent = rules, world = program) {
  return compileGame(
    game(
      gameplay(content),
      book.declare(
        {
          phase: 'plan',
          seed: 73,
          watch: 0,
          departure: 0,
          sent: 0,
          kills: 0,
          escaped: 0,
          bells: 0,
          lastBreach: null,
          fleet: [],
          towers: [],
        },
        world,
      ),
    ),
    options,
  )
}
export const plan = compileHarbor()
