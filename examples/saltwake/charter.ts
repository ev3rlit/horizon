import { z } from 'zod'
import { compileGame, game, records } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  cast,
  contribution,
  effect,
  impact,
  deriveAbility,
  scalar,
  type GameplayContent,
} from 'everlight-engine/gameplay'
import { lanes, reefs } from './chart'
import { buildings, emplacements, lensRange, bellPrice, returnSeconds, watches } from './fleets'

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
export const book = records(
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
const pierce = deriveAbility(impact, { kind: 'Ability', id: 'Impact' }, 'Pierce', {
  op: 'add',
  path: ['implementation', 'parameters', 'steps', 1],
  value: { op: 'apply', effect: 'Split', to: 'target' },
})
const strikes = deriveAbility(pierce, { kind: 'Ability', id: 'Impact' }, 'Ignite', {
  op: 'add',
  path: ['implementation', 'parameters', 'steps', 1],
  value: { op: 'apply', effect: 'Cinder', to: 'target' },
})
const trades = buildings.flatMap((k) => [
  { id: 'Build.' + k, cost: emplacements[k].cost },
  { id: 'Upgrade.' + k, cost: emplacements[k].upgrade },
])
const stacking = { grouping: 'ByTarget', maxStacks: 1, overflow: 'Refresh' } as const
export const rules: GameplayContent = {
  ...strikes,
  definitions: [
    ...strikes.definitions,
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
    contribution('Return', 'Flow', -2.35, {
      duration: returnSeconds,
      grantedTags: ['Tide.Returning'],
      cue: 'Tide.Crest',
    }),
    effect('Rest', { duration: 4, grantedTags: ['Cooldown.Bell'] }),
    contribution('Split', 'Plate', -4, { duration: 3, stacking, grantedTags: ['Hull.Sundered'] }),
    contribution('Exposed', 'Plate', -14, {
      duration: 4,
      stacking,
      grantedTags: ['Crown.Broken'],
      cue: 'Crown.Break',
    }),
    contribution('Cinder', 'Health', -3, {
      duration: 2,
      period: 0.5,
      stacking: { grouping: 'BySource', maxStacks: 1, overflow: 'Refresh', periodReset: 'Never' },
      grantedTags: ['Deck.Burning'],
      cue: 'Deck.Sparks',
    }),
    ...[0, 1].flatMap((tier) => [
      effect('Focus.T' + tier, {
        durationType: 'Infinite',
        grantedTags: ['Lens.Active'],
        modifiers: [
          { attribute: 'Power', operation: 'Add', magnitude: scalar(emplacements.lens.power[tier]) },
          { attribute: 'Reach', operation: 'Add', magnitude: scalar(lensRange[tier]) },
        ],
      }),
      ...(['bolt', 'fire'] as const).map((k) =>
        contribution('Reload.' + k + '.T' + tier, 'Busy', 1, { duration: emplacements[k].delay[tier] }),
      ),
    ]),
    cast(
      'Ring',
      { costs: [{ attribute: 'Echo', amount: bellPrice }], cooldown: 'Rest' },
      { op: 'commit', key: 'Sound' },
      { op: 'apply', effect: 'Return', to: 'target' },
    ),
    ...trades.map(({ id, cost }) =>
      cast(
        id,
        { costs: [{ attribute: 'Silver', amount: cost }] },
        { op: 'commit', key: 'Buy' },
        { op: 'cue', tag: 'Harbor.Paid' },
      ),
    ),
  ],
  actors: [
    { id: 'Beacon', attributes: ['Lantern'], grants: ['Ring', 'Impact', ...trades.map((t) => t.id)] },
    { id: 'north', attributes: ['Current'] },
    { id: 'south', attributes: ['Current'] },
  ],
}
export const options = { processors: [abilities, book] }
export function compileHarbor(content: GameplayContent = rules) {
  return compileGame(
    game(
      gameplay(content),
      book.declare({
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
      }),
    ),
    options,
  )
}
export const plan = compileHarbor()
