import { z } from 'zod'
import { compileGame, game, records } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  abilitySet,
  gameplay,
  type GameplayContent,
} from 'everlight-engine/gameplay'
import * as s from 'everlight-engine/gameplay/spells'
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
export const creaseCost = 1
export const maxHealth = 9,
  maxInk = 3

// A turn is one simulation second. The paper clock stays still while choosing.
const turns = (count: number) => s.duration(s.seconds(count))
const refresh = s.stack({ by: 'target', maximum: 1, overflow: 'Refresh' })
export const Draw = s.effect('Draw', s.execute('ink.draw'))
export const Crease = s.effect(
  'Crease',
  turns(1),
  s.change('Transfer', 1),
  s.grantTag('Paper.Folded'),
  s.cue('Crease.Rustle'),
)
export const Fold = s.ability(
  'Fold',
  s.commit('Paint', s.pay(s.cost('Ink', creaseCost))),
  s.apply(s.self(), Crease),
)
const Wet = s.effect(
  'Wet',
  turns(2),
  s.change('Vulnerable', 1),
  s.grantTag('Ink.Wet'),
  refresh,
  s.cue('Ink.Blush'),
)
export const Brush = s.compose(s.impact, 'Brush', s.append(s.apply(s.target(), Wet)))
export const Thorn = s.effect(
  'Thorn',
  turns(2),
  s.every(s.seconds(1), s.damage(1)),
  s.grantTag('Ink.Thorn'),
  refresh,
  s.cue('Ink.Drip'),
)
const Breathe = s.effect('Breathe', s.change('Ink', 2), s.cue('Stone.Grind'))
const Walk = s.effect('Walk', s.change('Ink', 1), s.cue('Wings.Step'))
const Shelter = s.effect('Shelter', turns(1), s.change('Guard', 1), s.grantTag('Paper.Cover'))
export const Rest = s.ability('Rest', s.apply(s.recipient(), Breathe), s.apply(s.recipient(), Shelter))
export const Step = s.ability('Step', s.apply(s.recipient(), Walk))
const gifts = charms.flatMap((key) => {
  const { attribute, strength } = talismans[key]
  const gift = s.effect(
    'Gift.' + key,
    s.permanent(),
    s.change(attribute, strength),
    s.grantTag('Charm.' + key),
  )
  return [gift, abilitySet('Talisman.' + key, { effects: [{ definition: gift.id }] })]
})
export const rules: GameplayContent = {
  ...s.catalog(
    s.impact,
    Brush,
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
    Draw,
    Crease,
    Wet,
    Thorn,
    Breathe,
    Walk,
    Shelter,
    Fold,
    Rest,
    Step,
    ...gifts,
  ),
  actors: [
    { id: 'Haneul', attributes: ['Crane'], grants: [Fold.id, s.impact.id, Brush.id, Step.id, Rest.id] },
  ],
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
