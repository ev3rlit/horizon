import { z } from 'zod'
import { compileGame, records, rows as r } from 'everlight-engine/composition'
import { EngineFault, issue } from 'everlight-engine/result'
import { chapterOrder } from '../content/quests'
import { products } from '../content/shop'
import { travelSchema, type Action, type Travel } from './types'

export function requireRule(allowed: unknown, code = 'travel.invalid'): asserts allowed {
  if (!allowed) throw new EngineFault(issue(code, { kind: 'rejection', path: ['travel'] }))
}

// Keep the plan identical in every slot. Only begin may populate this state.
export const initial = {
  trip: '',
  keeper: '',
  seed: 0,
  lastRequest: '',
  savedAt: 0,
  position: { region: 'farm', x: -8, z: 0, facing: 0 },
  signs: [],
  seen: [],
  tracked: null,
  quest: null,
  step: 'idle',
  clues: [],
  puzzle: null,
  receipts: [],
  stories: [],
  xp: 0,
  silver: 0,
  learned: [],
  owned: [],
  members: [],
  lineup: [],
  leader: 0,
  active: null,
  history: [],
  ending: 'none',
} as const
const empty = travelSchema.extend({
  trip: z.literal(''),
  lastRequest: z.literal(''),
  lineup: z.tuple([]),
  members: z.tuple([]),
})
const schema = z.union([empty, travelSchema])
export const book = r.rules(records('Travel', 1, schema))

type Kind = Exclude<Action['kind'], 'tame'> | 'begin'
const stamp = ['lastRequest', 'savedAt', 'position'] as const
const progress = ['seen', 'clues', 'step', 'puzzle', 'stories', 'signs'] as const
const close = ['active', 'step', 'puzzle', 'history'] as const
// Always restrict each command to the fields it owns. A field interaction cannot
// award silver, and a combat result can never add a party member.
const previous: Record<Exclude<Kind, 'focus'>, readonly (keyof Travel)[]> = {
  begin: Object.keys(initial) as (keyof Travel)[],
  save: [],
  track: ['tracked'],
  travel: [],
  accept: ['quest', 'step', 'clues', 'puzzle', 'tracked'],
  inspect: progress,
  solve: progress,
  discover: progress,
  story: ['stories', 'seen'],
  report: [
    'learned',
    'owned',
    'members',
    'quest',
    'step',
    'puzzle',
    'clues',
    'tracked',
    'ending',
    'stories',
  ],
  buy: ['owned'],
  equip: ['members'],
  rename: ['members'],
  arrange: ['lineup', 'leader'],
  leader: ['leader'],
  depart: ['active', 'lineup', 'leader'],
  checkpoint: ['active'],
  finish: close,
  retreat: close,
  cancel: ['active'],
  endParade: ['ending'],
}
// Saves contain the compiled command declarations. Keep v1 available solely for
// validating old saves before the persistence adapter migrates them to v2.
function compileTravel(legacy: boolean) {
  const swap = [...previous.accept, 'paused'] as const
  const columns: Partial<Record<Kind, readonly (keyof Travel)[]>> = legacy
    ? previous
    : {
        ...previous,
        begin: [...previous.begin, 'paused'],
        accept: swap,
        focus: swap,
        discover: [...progress, 'learned'],
      }
  const guards: Record<string, r.Value> = {}
  const commands: Record<string, r.Effect[]> = {}
  const sameTrip = r.eq(r.read('state.trip'), r.read('input.trip'))
  const fresh = r.not(
    r.select(
      'some',
      r.read('state.receipts'),
      'receipt',
      r.eq(r.read('receipt.key'), r.read('input.key')),
    ),
  )
  const price = r.get(r.read('data.prices'), r.read('input.item'))
  const reward = r.get(r.read('data.silver'), r.read('state.quest'))
  for (const kind of Object.keys(columns) as Kind[]) {
    const during = ['checkpoint', 'finish', 'retreat', 'cancel'].includes(kind)
    const active = r.not(r.eq(r.read('state.active'), null))
    const requirements: r.Value[] = [sameTrip, during ? active : r.not(active)]
    if (kind === 'report')
      requirements.push(
        r.eq(r.read('state.step'), 'report'),
        r.eq(r.read('state.quest'), r.read('input.item')),
      )
    if (kind === 'buy') requirements.push(r.op('lte', price, r.read('state.silver')))
    if (legacy && kind === 'accept') requirements.push(r.eq(r.read('state.quest'), null))
    if (kind === 'endParade') requirements.push(r.eq(r.read('state.ending'), 'parade'))
    if (during) requirements.push(r.eq(r.read('state.active.input.attempt'), r.read('input.attempt')))
    const receipt = ['buy', 'report', 'finish', 'retreat', 'cancel'].includes(kind)
    if (receipt) requirements.push(fresh)
    guards[kind] = kind === 'begin' ? r.eq(r.read('state.trip'), '') : r.all(...requirements)
    const effects: r.Effect[] = []
    if (kind === 'report')
      effects.push(
        r.set('silver', r.op('add', r.read('state.silver'), reward)),
        r.set('xp', r.op('add', r.read('state.xp'), 100)),
      )
    if (kind === 'buy') effects.push(r.set('silver', r.op('sub', r.read('state.silver'), price)))
    if (receipt)
      effects.push(
        r.insert(
          'receipts',
          r.fields({ key: r.read('input.key'), request: r.read('input.next.lastRequest') }),
        ),
      )
    for (const field of new Set([...stamp, ...columns[kind]!]))
      effects.push(r.set(field, r.read('input.next.' + field)))
    commands[kind] = effects
  }
  return compileGame(
    book.declare(empty.parse(legacy ? initial : { ...initial, paused: [] }), {
      data: {
        prices: Object.fromEntries(products.map((p) => [p.id, p.price])),
        silver: Object.fromEntries(chapterOrder.map((q) => [q.id, q.silver])),
      },
      views: guards,
      guards,
      commands,
    }),
    { processors: [book] },
  )
}
export const plan = compileTravel(false)
export const legacyPlan = () => compileTravel(true)
export type Run = ReturnType<typeof plan.create>
export function state(run: Run): Travel {
  const t = run.processor(book).state
  requireRule(t.trip !== '')
  return t as Travel
}
