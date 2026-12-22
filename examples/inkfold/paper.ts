import { z } from 'zod'
import { compileGame, game, records } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  abilitySet,
  cast,
  contribution,
  deriveAbility,
  effect,
  gameplay,
  impact,
  type GameplayContent,
} from 'everlight-engine/gameplay'
import { side } from './grid'
import { charms, chapters, kinds, talismans } from './journey'

const address = z
  .int()
  .min(0)
  .max(side * side - 1)
const revision = z.int().nonnegative()
export const order = z.discriminatedUnion('action', [
  z.strictObject({ revision, action: z.enum(['across', 'down', 'rest']) }),
  z.strictObject({ revision, action: z.literal('step'), cell: address }),
  z.strictObject({ revision, action: z.literal('cut'), cell: address }),
])
export type Order = z.infer<typeof order>
const identity = z.int().positive()
const figure = z.strictObject({ id: identity, at: address, kind: z.enum(kinds) })
const notice = z.strictObject({
  from: identity,
  cells: z.array(address).min(1).max(side),
  power: z.int().positive(),
})
const passage = z.strictObject({
  path: z.enum(['brook', 'pass']),
  charm: z.enum(charms),
  rotation: z.int().min(0).max(3),
  reverse: z.boolean(),
})
const unique = (ids: (string | number)[]) => new Set(ids).size === ids.length
export type Figure = z.infer<typeof figure>
export type Notice = z.infer<typeof notice>
export const book = records(
  'Paper',
  1,
  z
    .strictObject({
      seed: z.int().positive().max(999999),
      phase: z.enum(['turn', 'cleared', 'dead', 'won']),
      revision,
      moves: z.int().nonnegative(),
      turn: z.int().positive(),
      folds: z.int().nonnegative(),
      kills: z.int().nonnegative(),
      origin: z.int().nonnegative(),
      received: z.int().nonnegative(),
      at: address,
      foes: z.array(figure).max(6),
      wells: z.array(address).max(5),
      marks: z.array(notice).max(6),
      route: z.array(passage).max(chapters.length - 1),
      offers: z.array(passage).max(2),
      cause: z.string().max(40),
    })
    .refine(
      (s) =>
        unique([s.at, ...s.foes.map((f) => f.at)]) &&
        unique(s.foes.map((f) => f.id)) &&
        unique([...s.route, ...s.offers].map((f) => f.charm)) &&
        unique(s.wells) &&
        s.revision === s.moves + s.route.length &&
        s.folds <= s.moves &&
        s.origin + s.turn - 1 === s.moves &&
        s.offers.length === (s.phase === 'cleared' ? 2 : 0),
    ),
)
// A named, linked computation uses the simulation's saved random cursor.
export const spine = AbilityRuntime.processor(
  {},
  {
    extensions: {
      executions: {
        'ink.draw': {
          validate(parameters) {
            if (Object.keys(parameters).length) throw Error('Unexpected draw parameters')
          },
          outputs: () => ['Die'],
          execute(context, output) {
            output.modify('Die', context.random(), 'Override')
          },
        },
      },
    },
  },
)
const strokes = deriveAbility(impact, { kind: 'Ability', id: 'Impact' }, 'Brush', {
  op: 'add',
  path: ['implementation', 'parameters', 'steps', 1],
  value: { op: 'apply', effect: 'Wet', to: 'target' },
})
export const creaseCost = 1
export const maxHealth = 9,
  maxInk = 3
const refresh = { grouping: 'ByTarget', maxStacks: 1, overflow: 'Refresh' } as const
export const rules: GameplayContent = {
  ...strokes,
  definitions: [
    ...strokes.definitions,
    attributeSet(
      'Crane',
      { id: 'Health', base: maxHealth, min: 0, max: maxHealth },
      { id: 'Ink', base: 2, min: 0, max: maxInk },
      { id: 'Die', base: 0, min: 0, max: 1 },
      { id: 'Transfer', base: 0 },
      { id: 'Guard', base: 0 },
      ...charms.map((k) => ({ id: talismans[k].attribute, base: k === 'brush' || k === 'cut' ? 2 : 0 })),
    ),
    attributeSet('Shadow', { id: 'Health', base: 3, min: 0 }, { id: 'Vulnerable', base: 0 }),
    effect('Draw', {
      executions: [{ kind: 'ExecutionCalculation', id: 'ink.draw', version: 1, parameters: {} }],
    }),
    contribution('Crease', 'Transfer', 1, {
      duration: 1,
      grantedTags: ['Paper.Folded'],
      cue: 'Crease.Rustle',
    }),
    contribution('Wet', 'Vulnerable', 1, {
      duration: 2,
      grantedTags: ['Ink.Wet'],
      stacking: refresh,
      cue: 'Ink.Blush',
    }),
    contribution('Thorn', 'Health', -1, {
      duration: 2,
      period: 1,
      grantedTags: ['Ink.Thorn'],
      stacking: refresh,
      cue: 'Ink.Drip',
    }),
    contribution('Breathe', 'Ink', 2, { cue: 'Stone.Grind' }),
    contribution('Walk', 'Ink', 1, { cue: 'Wings.Step' }),
    contribution('Shelter', 'Guard', 1, { duration: 1, grantedTags: ['Paper.Cover'] }),
    cast(
      'Fold',
      { costs: [{ attribute: 'Ink', amount: creaseCost }] },
      { op: 'commit', key: 'Paint' },
      { op: 'apply', effect: 'Crease', to: 'owner' },
    ),
    cast('Rest', {}, { op: 'apply', effect: 'Breathe' }, { op: 'apply', effect: 'Shelter' }),
    cast('Step', {}, { op: 'apply', effect: 'Walk' }),
    ...charms.flatMap((key) => {
      const v = talismans[key]
      return [
        contribution('Gift.' + key, v.attribute, v.strength, {
          durationType: 'Infinite',
          grantedTags: ['Charm.' + key],
        }),
        abilitySet('Talisman.' + key, { effects: [{ definition: 'Gift.' + key }] }),
      ]
    }),
  ],
  actors: [{ id: 'Haneul', attributes: ['Crane'], grants: ['Fold', 'Impact', 'Brush', 'Step', 'Rest'] }],
  random: 'simulation',
}
export function compileBook(content: GameplayContent = rules) {
  return compileGame(
    game(
      gameplay(content),
      book.declare({
        phase: 'turn',
        seed: 317,
        revision: 0,
        at: 16,
        moves: 0,
        turn: 1,
        folds: 0,
        kills: 0,
        received: 0,
        origin: 0,
        cause: '',
        foes: [],
        marks: [],
        wells: [],
        route: [],
        offers: [],
      }),
    ),
    { processors: [spine, book] },
  )
}
export const plan = compileBook()
