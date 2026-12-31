import { failure } from './plan.js'
import { ok, type Result } from '../result.js'
import type { Session, Raw, Receipt, ActionEvent } from './types.js'

export interface Destination {
  session: Session
  channels: readonly string[]
  /** A world owner can validate identity against its live handle on every dispatch. */
  current?: () => boolean
}
export type Delivery = { scope: string; generation: number; player: string; result: Result<Receipt> }
/** Route only the declared partitions. Shared channels require explicit broadcast. */
export function route(targets: readonly Destination[], broadcast = false) {
  const channels = new Map<string, Destination[]>()
  for (const target of targets)
    for (const ch of target.channels) {
      const group = channels.get(ch) ?? []
      if (group.some((d) => d.session === target.session) || (!broadcast && group.length))
        throw new Error('input.assignment')
      channels.set(ch, [...group, target])
    }
  return {
    submit(raw: Raw): Delivery[] {
      const group = channels.get(raw.channel) ?? []
      return group.map(({ session, current }) => {
        const { scope, generation, player } = session
        const stale = current && !current()
        if (stale) session.close()
        return { scope, generation, player, result: stale ? failure('generation') : session.submit(raw) }
      })
    },
    disconnect(source: string, epoch: number, t: number) {
      return targets.map((d) => d.session.disconnect(source, epoch, t))
    },
  }
}

/** A consumer cursor advances independently of the latest state. */
export function reader(s: Session, after = 0) {
  let cursor = after
  return {
    cursor: () => cursor,
    drain(): Result<ActionEvent[]> {
      const result = s.read(cursor)
      if (!result.ok) return result
      cursor = result.value.at(-1)?.sequence ?? cursor
      return ok(result.value)
    },
  }
}
