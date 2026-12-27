import type { TrainingLease, TrainingSpace, TrainingPoint } from 'everlight-engine/hosting'
import { cards, requiresTarget, sides, type Animal, type Card, type Decision } from '../cards'
import { skills, passives, contracts, wardRank } from '../grimoire'
import { forms, elements } from '../spell'
import type { Outcome, Report } from '../battle'
import { next, rally, simulate, start, verdict, type Journey } from '../journey'
import { actions, draft, indices, select } from './draft'
export { draft } from './draft'

const sign = { dawn: 1, dusk: -1, draw: 0 }
const end = { dawn: 'victory', dusk: 'defeat', draw: 'draw' } as const
export const weights = [0, 0, 0.1, 0.1, 0.1, 1]
export const reward = (round: number, outcome: Outcome) =>
  round === 1 ? 0 : weights[round] * sign[outcome]
function q(x: number, k: number) {
  if (!Number.isFinite(x) || x < 0) throw Error('Invalid stat')
  return x / (x + k)
}

// Generate names and values from the same ordered fields. No localization or map traversal order.
type Field<T> = readonly [string, (value: T) => number]
function oneHot<T>(
  name: string,
  keys: readonly string[],
  read: (x: T) => string | undefined,
): Field<T>[] {
  return keys.map((key) => [name + '.' + key, (x) => Number(read(x) === key)])
}
const unit: Field<Animal>[] = [
  ['present', () => 1],
  ['health', (u) => q(u.stats.health, 128)],
  ['mana', (u) => q(u.stats.mana, 48)],
  ['power', (u) => q(u.stats.power, 16)],
  ['pace', (u) => q(u.stats.pace, 48)],
  ['resist', (u) => q(u.stats.resist, 24)],
  ['haste', (u) => q(u.stats.haste, 4)],
  ['glyphs', (u) => q(u.spell.length, 2)],
  [
    'parts',
    (u) =>
      q(
        u.spell.reduce((n, g) => n + g.parts.length, 0),
        2,
      ),
  ],
  [
    'wraps',
    (u) =>
      q(
        u.spell.reduce((n, g) => n + g.wraps.length, 0),
        2,
      ),
  ],
  ['wardRank', (u) => q(wardRank(u.spell), 1)],
  ...oneHot<Animal>('form', forms, (u) => u.spell[0].form),
  ...oneHot<Animal>('element', elements, (u) => u.spell[0].element),
  ...oneHot<Animal>('skill', Object.keys(skills).sort(), (u) => u.skill),
  ...oneHot<Animal>('passive', Object.keys(passives).sort(), (u) => u.passive),
  ...oneHot<Animal>('pact', Object.keys(contracts).sort(), (u) => u.pact),
]
const card: Field<Card>[] = [
  ['present', () => 1],
  ['target', (c) => Number(requiresTarget(c))],
  ...oneHot<Card>('kind', ['recruit', 'edit', 'stat', 'rule', 'equip'], (c) => c.action.kind),
  ...oneHot<Card>('card', [...cards.keys()].sort(), (c) => c.id),
]
const header = [
  'round',
  'outcome',
  'ticks',
  'damage.dawn',
  'damage.dusk',
  'barrier.dawn',
  'barrier.dusk',
  'count.dawn',
  'count.dusk',
  'offers.dawn',
  'picks.dawn',
  'offers.dusk',
  'picks.dusk',
  'terminal',
]
function labels<T>(prefix: string, fields: Field<T>[]) {
  return indices.flatMap((i) => fields.map(([name]) => [prefix, i, name].join('.')))
}
export const space: TrainingSpace = {
  protocol: 1,
  task: 'spellimals-draft-v1',
  fields: [...header, ...sides.flatMap((side) => labels('unit.' + side, unit)), ...labels('hand', card)],
  seats: [{ name: 'dawn', actions }],
}
function append<T>(out: number[], fields: Field<T>[], items: T[]) {
  for (const i of indices) for (const [, read] of fields) out.push(items[i] ? read(items[i]) : 0)
}
export function observe(
  game: Journey,
  report: Report,
  menu = game.round === 5 ? undefined : draft(game),
) {
  const { round, party, log } = game
  if (report.seed !== log.seed || round !== report.round || round > 5 || round < 1)
    throw Error('Stale report')
  const final = round === 5
  const result = verdict(report)
  const support = final ? undefined : rally({ turns: [...log.turns, result] })
  const out = [
    round / 5,
    sign[result.outcome],
    result.frame / 2100,
    ...result.damage.map((n) => q(n, 512)),
    ...sides.map((s) => (support?.side === s ? support.barrier / 45 : 0)),
    ...sides.map((s) => party[s].units.length / 7),
    ...sides.flatMap((s) =>
      final ? [0, 0] : [party[s].rules.cardOfferCount / 6, party[s].rules.cardPickCount / 4],
    ),
    Number(final),
  ]
  for (const side of sides) append(out, unit, final ? [] : party[side].units)
  append(out, card, final ? [] : menu!.hand)
  if (out.length !== space.fields.length || out.some((v) => !Number.isFinite(v) || Math.abs(v) > 1))
    throw Error('Invalid observation')
  return out
}
type Prepared = { game: Journey; report: Report }
type Input = { action: number; choice: Decision; hand: string[]; reasons: string[] }
export type JourneyEvent = Pick<Journey, 'log' | 'party' | 'round'> &
  Partial<Input> & {
    seed: number
    verdict: ReturnType<typeof verdict>
    point: TrainingPoint
    tailReset?: boolean
  }
export function createLease(
  onEvent?: (event: JourneyEvent) => void,
  onTick?: Parameters<typeof simulate>[1],
) {
  function prepare(game: Journey): Prepared {
    return { game, report: simulate(game, onTick) }
  }
  let first: Prepared | undefined, current: Prepared | undefined
  let menu: ReturnType<typeof draft> | undefined
  let ticks = 0,
    closed = false
  function publish(state: Prepared, input?: Input, tailReset = false): TrainingPoint {
    const { game, report } = state,
      { round, log, party } = game
    const final = round === 5
    const options = final ? undefined : draft(game)
    const frame = input ? report.frame : 0
    const elapsed = input ? ticks + frame : 0
    const point: TrainingPoint = {
      observation: observe(game, report, options),
      mask: options?.mask.slice() ?? actions.map(() => false),
      reward: reward(round, report.outcome),
      ticks: frame,
      atUs: Math.round((elapsed * 1e6) / 60),
      reason: final ? end[report.outcome] : input ? 'decision' : 'initial',
    }
    current = state
    menu = options
    ticks = elapsed
    onEvent?.(
      structuredClone({
        seed: log.seed,
        round,
        log,
        party,
        verdict: verdict(report),
        point,
        ...input,
        tailReset,
      }),
    )
    return point
  }
  return {
    reset(seed: number) {
      if (closed || menu) throw Error('Closed or active')
      if (first?.game.log.seed === seed) return publish(structuredClone(first), undefined, true)
      const state = prepare(start(seed))
      first ??= structuredClone(state)
      return publish(state)
    },
    step(row: readonly number[]) {
      if (closed || !current || !menu) throw Error('Inactive')
      if (row.length !== 1) throw Error('Expected one action')
      const action = row[0],
        choice = select(menu, action)
      const { game, report } = current
      return publish(prepare(next(game, report, choice)), {
        action,
        choice,
        hand: menu.hand.map((c) => c.id),
        reasons: menu.reasons,
      })
    },
    close() {
      closed = true
      current = first = menu = undefined
    },
  } satisfies TrainingLease
}
