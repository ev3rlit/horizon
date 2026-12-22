import { z } from 'zod'
import { compileGame, game, records } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  effect,
  gameplay,
  impact,
  type GameplayContent,
} from 'everlight-engine/gameplay'

export const side = 5
export const column = (n: number) => n % side
export const row = (n: number) => Math.floor(n / side)
export const square = (x: number, y: number) => x + side * y
export type Fold = 'across' | 'down'
export function turnOver(cell: number, fold: Fold) {
  const x = column(cell),
    y = row(cell)
  return fold === 'across' ? square(side - 1 - x, y) : square(x, side - 1 - y)
}
const address = z
  .int()
  .min(0)
  .max(side * side - 1)
const figure = z.strictObject({ id: z.int().positive(), at: address, kind: z.enum(['crow']) })
const notice = z.strictObject({
  from: z.int().positive(),
  cells: z.array(address).min(1),
  power: z.int().positive(),
})
export type Figure = z.infer<typeof figure>
export type Notice = z.infer<typeof notice>
export const book = records(
  'Paper',
  1,
  z
    .strictObject({
      phase: z.enum(['turn', 'cleared', 'dead']),
      revision: z.int().nonnegative(),
      at: address,
      foes: z.array(figure),
      marks: z.array(notice),
    })
    .refine((s) => new Set([s.at, ...s.foes.map((f) => f.at)]).size === 1 + s.foes.length),
)
export const spine = AbilityRuntime.processor()
export const folding = 'Fold'
export const rules: GameplayContent = {
  ...impact,
  definitions: [
    ...impact.definitions,
    attributeSet(
      'Crane',
      { id: 'Health', base: 9, min: 0, max: 9 },
      { id: 'Ink', base: 2, min: 0, max: 3 },
    ),
    attributeSet('Shadow', { id: 'Health', base: 3, min: 0 }),
    effect('Crease', {
      duration: 1,
      grantedTags: ['Paper.Folded'],
      cue: 'Crease.Rustle',
    }),
    cast(
      folding,
      { costs: [{ attribute: 'Ink', amount: 1 }] },
      { op: 'commit', key: 'Paint' },
      { op: 'apply', effect: 'Crease', to: 'owner' },
    ),
  ],
  actors: [{ id: 'Haneul', attributes: ['Crane'], grants: [folding, 'Impact'] }],
  random: 'simulation',
}
export function compileBook(content: GameplayContent = rules) {
  return compileGame(
    game(
      gameplay(content),
      book.declare({
        phase: 'turn',
        revision: 0,
        at: 16,
        foes: [],
        marks: [],
      }),
    ),
    { processors: [spine, book] },
  )
}
export const plan = compileBook()
