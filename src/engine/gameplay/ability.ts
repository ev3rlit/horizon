import {
  above,
  add,
  and,
  atLeast,
  atomic,
  durationTicks,
  detail,
  reason,
  ensure,
  gameTick,
  increment,
  maximum,
  minimum,
  multiply,
  sequence,
  set,
  type Effect,
  type Expression,
  type Location,
  type Part,
  type Seconds,
} from '../composition/index.js'

/** Each step sees the preceding result. A rejection or failure rolls back
 * the whole synchronous use, including reactions in other entities. */
export const ability = (...steps: Part<Effect>[]) => atomic(sequence(...steps))

/** A spendable balance is a discrete, unmodified component with a zero floor.
 * Put discounts and buffs in the price expression, not on the balance. */
export const affords = (balance: Location, amount: Expression) =>
  and(above(amount, 0), atLeast(balance, amount))

export const spend = (balance: Location, amount: Expression) =>
  sequence(
    ensure(above(amount, 0), reason('ability.cost', detail('required', amount))),
    ensure(
      atLeast(balance, amount),
      reason('ability.resource', detail('available', balance), detail('required', amount)),
    ),
    increment(balance, multiply(-1, amount)),
  )

/** Absolute microsecond columns can be shared by several actions and observed
 * with deadline(). There is no repeating timer or countdown mutation. */
export const ready = (until: Location) => atLeast(gameTick(), until)
export const remainingTicks = (until: Location) => maximum(0, add(until, multiply(-1, gameTick())))

export function cooldown(until: Location, delay: Seconds): Effect {
  const ticks = durationTicks(delay)
  return sequence(
    ensure(
      ready(until),
      reason(
        'ability.cooldown',
        detail('readyAt', until),
        detail('remainingTicks', remainingTicks(until)),
      ),
    ),
    ensure(above(ticks, 0), reason('ability.duration', detail('seconds', delay))),
    set(until, add(gameTick(), ticks)),
  )
}

/** Never turn negative damage into healing or let an overkill cross zero. */
export const damage = (life: Location, amount: Expression) =>
  sequence(
    ensure(above(life, 0), reason('target.depleted', detail('health', life))),
    ensure(above(amount, 0), reason('ability.damage', detail('damage', amount))),
    increment(life, multiply(-1, minimum(life, amount))),
  )
