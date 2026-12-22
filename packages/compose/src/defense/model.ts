import { z } from 'zod'
import type { Point } from '../path.js'
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/)
const tag = z.string().min(1)
const count = z.int().nonnegative()
const positive = z.number().positive()
const point = z.strictObject({ x: z.number(), y: z.number() })
const route = z
  .strictObject({ length: positive, points: point.array().min(2), lengths: z.number().array() })
  .refine(
    (p) =>
      p.lengths.length === p.points.length &&
      p.lengths[0] === 0 &&
      p.lengths.at(-1) === p.length &&
      p.lengths.every((n, i) => i === 0 || n > p.lengths[i - 1]),
    'Route distances must increase from zero to the declared length',
  )
const unit = z.strictObject({
  name: z.string().optional(),
  hp: z.int().positive(),
  speed: positive,
  armor: count,
  radius: positive,
  leak: count,
  bounty: count,
  stopOnReverse: z.boolean().optional(),
  onSpawn: id.optional(),
  onCast: z.strictObject({ effect: tag, event: id }).optional(),
})
const tower = z
  .strictObject({
    name: z.string().optional(),
    text: z.string().optional(),
    cost: count,
    upgrade: count,
    range: z.tuple([positive, positive]),
    power: z.tuple([count, count]),
    delay: z.tuple([z.number().nonnegative(), z.number().nonnegative()]),
    attack: tag.optional(),
    splash: positive.optional(),
    aura: z.strictObject({ effect: tag, range: z.tuple([count, count]) }).optional(),
  })
  .refine(
    (t) => (t.attack ? !t.aura && t.delay.every((v) => v > 0) : !!t.aura && !t.splash),
    'Specify either an attack with delays or an aura',
  )
const entry = z.strictObject({ at: count, lane: id, unit: id })
const wave = z.strictObject({
  name: z.string().optional(),
  tip: z.string().optional(),
  entries: entry.array().min(1),
})
const keys = z.strictObject({ units: id, species: id, wave: id, uses: id, running: id, cast: id })
const economy = z.strictObject({
  currency: id,
  balance: count,
  energy: id,
  initial: count,
  capacity: count,
  refund: z.number().min(0).max(1),
  receipt: tag,
})
const labels = z.strictObject({
  invalid: tag,
  terminal: tag,
  waiting: tag,
  empty: tag,
  locked: tag,
  blocked: tag,
  occupied: tag,
  missing: tag,
  maxed: tag,
  passive: tag,
  denied: tag,
  energy: z.tuple([z.string(), z.string()]),
  funds: z.tuple([z.string(), z.string()]),
})
export const defenseSchema = z
  .strictObject({
    id,
    seed: z.int().positive(),
    interval: z.int().positive(),
    keys,
    events: z
      .strictObject({ start: id, warning: id, defeat: id, breach: id, reward: id })
      .partial()
      .optional(),
    limits: z.strictObject({ seed: z.int().positive(), units: z.int().positive() }).optional(),
    base: z.strictObject({ id, position: point, health: z.int().positive(), attributes: id }),
    routes: z.record(id, route),
    sites: point.array().min(1),
    units: z.record(id, unit),
    towers: z.record(id, tower),
    waves: wave.array().min(1),
    economy,
    labels,
    attributes: z.strictObject({ route: id, unit: id, armor: id, velocity: id, auraTag: tag }),
    schedule: z
      .strictObject({
        scales: positive.array().min(1),
        swap: z
          .strictObject({
            pair: z.tuple([id, id]),
            seedFactor: count,
            waveFactor: count,
            modulus: z.int().positive(),
            threshold: count,
          })
          .optional(),
      })
      .optional(),
    rewards: z.strictObject({
      everyKills: z.int().positive().optional(),
      waveFunds: count,
      waveEnergy: count,
    }),
    combat: z.strictObject({ minDamage: count, warning: z.number().min(0).max(1) }),
  })
  .superRefine((c, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message })
    const k = c.keys
    if (c.limits && (c.seed > c.limits.seed || c.waves.some((w) => w.entries.length > c.limits!.units)))
      bad('Seed or wave exceeds configured limits')
    const unique = (names: string[]) => {
      if (new Set(names).size !== names.length) bad('Conflicting names: ' + names.join(', '))
    }
    unique([
      k.units,
      k.uses,
      k.wave,
      'seed',
      'phase',
      'towers',
      'kills',
      'sent',
      'departure',
      'escaped',
      'lastBreach',
    ])
    unique([k.species, 'id', 'd', 'lane', 'at'])
    unique([k.cast, 'build', 'upgrade', 'sell', 'priority'])
    unique([k.running, 'paused', 'plan', 'victory', 'loss'])
    unique([c.base.id, ...Object.keys(c.routes)])
    unique([c.economy.currency, c.economy.energy, 'Health'])
    if (c.economy.initial > c.economy.capacity) bad('Energy exceeds capacity')
    if (!Object.keys(c.towers).length) bad('Expected at least one tower')
    for (const { entries } of c.waves)
      for (const e of entries) {
        if (!Object.hasOwn(c.routes, e.lane)) bad('Unknown route ' + e.lane)
        if (!Object.hasOwn(c.units, e.unit)) bad('Unknown unit ' + e.unit)
      }
    const swap = c.schedule?.swap
    if (swap) {
      unique(swap.pair)
      if (swap.pair.some((lane) => !Object.hasOwn(c.routes, lane)) || swap.threshold > swap.modulus)
        bad('Invalid route permutation')
    }
  })
export type Defense = z.infer<typeof defenseSchema>
export type Lane<C extends Defense> = keyof C['routes'] & string
export type Species<C extends Defense> = keyof C['units'] & string
export type Kind<C extends Defense> = keyof C['towers'] & string
export type Member<C extends Defense> = { lane: Lane<C> } & Record<C['keys']['species'], Species<C>>
export type Unit<C extends Defense> = Member<C> & { id: number; d: number }
export type Tower<C extends Defense> = {
  id: number
  spot: number
  kind: Kind<C>
  tier: 0 | 1
  priority: 'near' | 'strong'
  tally: number
}
export type Order<C extends Defense> =
  | { op: C['keys']['cast']; lane: Lane<C> }
  | { op: 'build'; spot: number; kind: Kind<C> }
  | { op: 'sell' | 'upgrade' | 'priority'; spot: number; id: number }
export type Pulse<C extends Defense> = {
  kind: string
  p: Point
  from?: Point
  target?: number
  source?: number
  value?: number
  lane?: Lane<C>
}
export type State<C extends Defense> = {
  seed: number
  phase: 'plan' | 'paused' | 'loss' | 'victory' | C['keys']['running']
  departure: number
  sent: number
  towers: Tower<C>[]
  kills: number
  escaped: number
  lastBreach: Species<C> | null
} & Record<C['keys']['units'], Unit<C>[]> &
  Record<C['keys']['wave'] | C['keys']['uses'], number>
export function group<L extends string, U extends string>(
  lane: L,
  unit: U,
  size: number,
  at: number,
  interval: number,
) {
  z.int().positive().parse(size)
  return Array.from({ length: size }, (_, i) => ({ at: at + i * interval, lane, unit }))
}
export const defaultKeys = {
  units: 'units',
  species: 'type',
  wave: 'wave',
  uses: 'uses',
  running: 'active',
  cast: 'cast',
} as const
export const defaultLabels = {
  invalid: 'Invalid order',
  terminal: 'Match finished',
  waiting: 'Start the wave first',
  empty: 'Empty route',
  locked: 'Cooling down',
  blocked: 'Cannot cast',
  occupied: 'Site occupied',
  missing: 'Missing tower',
  maxed: 'Max level',
  passive: 'Support only',
  denied: 'Purchase denied',
  energy: ['Need ', ' energy'] as [string, string],
  funds: ['Missing ', ' funds'] as [string, string],
}
