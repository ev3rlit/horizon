import type { Fighter } from '../battle'
import type { Order } from './types'

export const tactics = { cooldown: 300, guard: 30, duration: 120, strike: 32 } as const
const known = (tactic: Order['tactic']) => tactic === 'strike' || tactic === 'guard'

/** A checkpoint can append commands only after the last committed frame. */
export function validOrders(
  orders: readonly Order[] | undefined,
  frame: number,
  previous: readonly Order[] = [],
  previousFrame = 0,
): boolean {
  if (
    !Number.isSafeInteger(frame) ||
    frame < 0 ||
    !Number.isSafeInteger(previousFrame) ||
    previousFrame < 0 ||
    previousFrame > frame
  )
    return false
  if (orders === undefined) return previous.length === 0
  if (
    !Array.isArray(orders) ||
    orders.length < previous.length ||
    orders.length > Math.ceil(frame / tactics.cooldown)
  )
    return false
  let ready = 1
  for (const [i, o] of orders.entries()) {
    if (
      !o ||
      Object.keys(o).length !== 2 ||
      !Number.isSafeInteger(o.frame) ||
      o.frame < ready ||
      o.frame > frame ||
      !known(o.tactic)
    )
      return false
    if (i < previous.length) {
      if (previous[i].frame !== o.frame || previous[i].tactic !== o.tactic || o.frame > previousFrame)
        return false
    } else if (o.frame <= previousFrame) return false
    ready = o.frame + tactics.cooldown
  }
  return true
}

/** Input is committed on its next simulation tick. A retreat before that tick discards the pending order. */
export function commandLog(saved: readonly Order[], playback: boolean) {
  const recorded = structuredClone(saved)
  const applied: Order[] = []
  let pending: Order | undefined
  const last = () => applied.at(-1)
  const cooldown = (frame: number) => {
    if (pending) return tactics.cooldown
    const previous = last()
    return previous ? Math.max(0, previous.frame + tactics.cooldown - (frame + 1)) : 0
  }
  return {
    cooldown,
    last,
    read: () => applied.slice(),
    request(frame: number, tactic: Order['tactic']) {
      if (playback || !known(tactic) || cooldown(frame) > 0) return false
      pending = { frame: frame + 1, tactic }
      return true
    },
    consume(frame: number) {
      const order = recorded[applied.length] ?? pending
      if (order?.frame !== frame) return
      applied.push(Object.freeze(order))
      pending = undefined
      return order
    },
  }
}

// Barrier is spent before personal Ward. An expiry can remove only the unspent
// part of this grant, without touching an earlier or later ally's protection.
export function protect(f: Fighter) {
  const read = () => f.body.actor.read('Barrier')
  const before = read(),
    blocked = f.blocked
  f.body.guard(tactics.guard)
  const amount = read() - before
  return {
    amount,
    expire() {
      const unused = Math.min(read(), amount - (f.blocked - blocked))
      if (unused > 0) f.body.guard(-unused)
    },
  }
}
