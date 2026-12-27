import { freeze } from '../declarations.js'
import { EngineFault, issue } from '../result.js'
import type { Actions } from './actions.js'
import type { Column } from './index.js'
import type { Declared, Packet } from './schema.js'

type Projection = {
  columns: readonly Column[]
  read: (column: Column, index: number) => number
  peer: string
  session: string
  epoch: number
  tick: number
  cursor: number
  after?: number
  last?: Map<string, Declared>
  samePoint?: boolean
}

type Player = { processed: number; ack: number; list: Actions['list'] }

const emptyFields = freeze<never[]>([])

function encode(value: number, step: number | undefined) {
  if (!step) return value
  const units = value / step
  if (!Number.isFinite(units) || Math.abs(units) > Number.MAX_SAFE_INTEGER)
    throw new EngineFault(issue('network.precision'))
  const rounded = Math.round(units) * step
  return rounded === 0 ? 0 : rounded
}

/** Build one recipient's packet and candidate baseline without advancing the connection.
 * Only the v1 host supplies player rights. Readers must address one stable state. */
export function projectPacket(input: Projection, player?: Player) {
  const { columns, read, peer, session, epoch, tick, cursor } = input
  const header = {
    version: 1 as const,
    peer,
    session,
    epoch,
    tick,
    cursor: cursor + 1,
    processed: player?.processed ?? 0,
  }
  const delta = cursor > 0 && input.after === cursor && input.last !== undefined
  // Only an acknowledged spectator baseline for this exact commitment can
  // skip sampling. A v1 player can write again without advancing the clock.
  if (!player && delta && input.samePoint && input.last) {
    const packet: Packet = { ...header, kind: 'delta', base: cursor, fields: emptyFields }
    return { packet: Object.freeze(packet), last: input.last }
  }
  // Spectators resample from the pinned point on resync. Existing players
  // keep their rate-limited samples even when requesting a full packet.
  const previous = delta || player ? input.last : undefined
  const updates: Declared[] = []
  const last = new Map<string, Declared>()
  for (let i = 0; i < columns.length; i++) {
    const column = columns[i]
    const { name, audience, step, interval, linear, field } = column
    if (audience && !audience.has(peer)) continue
    const prior = previous?.get(name)
    const writable = !!player && field.authority.kind === 'client' && field.authority.peer === peer
    // A processed command must reconcile predictions immediately.
    const sample =
      !prior || tick - prior.tick >= interval || (writable && player.ack !== player.processed)
    const row = sample
      ? { field: name, tick, value: encode(read(column, i), step), linear, writable }
      : prior
    last.set(name, row)
    if (!delta || !prior || prior.value !== row.value) updates.push(row)
  }
  const actions = delta ? undefined : player?.list(peer)
  const packet: Packet = delta
    ? {
        ...header,
        kind: 'delta',
        base: cursor,
        fields: updates.map(({ field, value, tick }) => ({ field, value, tick })),
      }
    : { ...header, kind: 'snapshot', fields: updates, ...(actions && { actions }) }
  return { packet: freeze(packet), last }
}
