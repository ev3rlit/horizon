/** A timed effect owner that can participate in a declaration publication. @module */
import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { ensure, type Values } from './branch.js'
import type { Participant } from './owner.js'

const key = z.string().min(1)
const tick = z.int().nonnegative()
const clock = z.strictObject({ id: key, hz: z.int().positive() }).readonly()
const effect = z.strictObject({
  id: key,
  at: tick,
  delta: z.number(),
  status: z.enum(['pending', 'consumed', 'cancelled']).default('pending'),
})
const source = z.strictObject({
  clock,
  tick,
  target: key,
  expiresAt: tick,
  value: z.number(),
  stacks: z.int().nonnegative(),
  cost: z.number().nonnegative(),
  effects: z.array(effect).readonly(),
})
const bindings = z.strictObject({
  version: key,
  clock: key,
  hz: key,
  target: key,
  mapping: z.literal('remainingTicks').optional(),
})

export type EffectClock = z.infer<typeof clock>
/** One target birth, an absolute expiry and an ordered ledger. Values include all prior debits. */
export type TimedEffectSource = z.input<typeof source>
/** Bind logical fields to the owning document's keys. Omit mapping to deny schema changes. */
export type EffectMigration = z.infer<typeof bindings>

/** Open a single logical timer. Only the same-clock, same-birth v1 → v2 migration is supported. */
export function openTimedEffects(input: TimedEffectSource, binding: EffectMigration) {
  checkTree(input)
  checkTree(binding)
  const fields = bindings.parse(binding)
  ensure(new Set([fields.version, fields.clock, fields.hz, fields.target]).size === 4, 'effectBinding')
  const initial = source.parse(input)
  const ids = new Set<string>()
  for (const e of initial.effects) {
    ensure(!ids.has(e.id) && e.at <= initial.expiresAt, 'effectSchedule')
    ensure(e.status !== 'consumed' || e.at <= initial.tick, 'effectFuture')
    ids.add(e.id)
  }
  type Timer = { version: 'v1' } | { version: 'v2'; remaining: number }
  type State = z.output<typeof source> & Timer & { expired: boolean }
  // A stable chronological sort preserves declaration order for simultaneous deliveries.
  let state: State = {
    ...initial,
    effects: [...initial.effects].sort((a, b) => a.at - b.at),
    version: 'v1',
    expired: false,
  }

  function advance(at: number, on: EffectClock = state.clock) {
    ensure(on.id === state.clock.id && on.hz === state.clock.hz, 'effectClock')
    ensure(Number.isSafeInteger(at) && at >= state.tick, 'effectTime')
    const applied: string[] = []
    let value = state.value
    const effects = state.effects.map((e) => {
      if (e.status !== 'pending' || e.at > at) return e
      value += e.delta
      ensure(Number.isFinite(value), 'effectOverflow')
      applied.push(e.id)
      return { ...e, status: 'consumed' as const }
    })
    // Events at the deadline belong to the expiring owner and precede expiration.
    const expiredNow = !state.expired && at >= state.expiresAt
    const timer: Timer =
      state.version === 'v1'
        ? { version: 'v1' }
        : { version: 'v2', remaining: Math.max(0, state.remaining - (at - state.tick)) }
    state = freeze({
      ...state,
      ...timer,
      tick: at,
      effects,
      value,
      expired: state.expired || expiredNow,
    })
    return { applied, expiredNow }
  }
  // Drain any overdue entries in the original order before the first edit.
  advance(initial.tick)

  function cancel(id: string) {
    const index = state.effects.findIndex((e) => e.id === id)
    if (index < 0 || state.effects[index].status !== 'pending') return false
    const effects = [...state.effects]
    effects[index] = { ...effects[index], status: 'cancelled' }
    state = freeze({ ...state, effects })
    return true
  }

  function match(values: Values) {
    ensure(values[fields.target] === state.target, 'effectTarget')
    ensure(
      values[fields.clock] === state.clock.id && values[fields.hz] === state.clock.hz,
      'effectClock',
    )
  }
  const prepare: Participant['prepare'] = (next, previous) => {
    match(previous)
    match(next)
    const from = state.version
    const to = next[fields.version]
    ensure(previous[fields.version] === from, 'effectVersion')
    if (from === to) return { install() {}, discard() {} }
    ensure(from === 'v1' && to === 'v2' && fields.mapping === 'remainingTicks', 'effectMapping')
    // A tick or a cancellation can occur after planning. Convert the state at the final boundary.
    let candidate: State | undefined
    return {
      validate() {
        if (state.version !== from) return 'authoring.effectVersion'
        candidate = freeze({
          ...state,
          version: 'v2',
          remaining: Math.max(0, state.expiresAt - state.tick),
        })
        return undefined
      },
      install() {
        state = candidate!
      },
      discard() {
        candidate = undefined
      },
    }
  }
  return Object.freeze({ read: () => state, advance, cancel, prepare })
}
