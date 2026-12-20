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
  local,
  maximum,
  minimum,
  multiply,
  sequence,
  set,
  withValue,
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

// Only the argument is supplied by the caller, and it is evaluated before
// introducing our name. No caller-provided effect enters the inner scope.
function quoted(name: string, amount: Expression, steps: (value: Expression) => Effect[]): Effect[] {
  if (typeof amount === 'number' || amount.kind === 'local') return steps(amount)
  const value = local(name)
  return [withValue(value, amount, sequence(steps(value)))]
}

export const spend = (balance: Location, amount: Expression) =>
  sequence(
    quoted('cost', amount, (cost) => [
      ensure(above(cost, 0), reason('ability.cost', detail('required', cost))),
      ensure(
        atLeast(balance, cost),
        reason('ability.resource', detail('available', balance), detail('required', cost)),
      ),
      increment(balance, multiply(-1, cost)),
    ]),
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
    quoted('damage', amount, (hit) => [
      ensure(above(hit, 0), reason('ability.damage', detail('damage', hit))),
      increment(life, multiply(-1, minimum(life, hit))),
    ]),
  )
