import {
  compileHosting,
  roomFragment,
  type CommandRequest,
  type CommandScope,
} from '../../packages/engine/src/hosting'
import { replica, type Network } from '../../packages/engine/src/network'
import { counter } from '../network-counter'
import { take } from './h2-fixed'
import { duel } from './duel'
import { cash, stock, items } from '../network-counter'
import type { DurableRoom } from '../../packages/engine/src/hosting'

export type Identity = { scope: CommandScope; epoch: number }
export const command = (
  who: Identity,
  sequence: number,
  id = 'buy',
  value?: number,
): CommandRequest => ({
  ...who,
  kind: 'submit',
  version: 2,
  sequence,
  id,
  ...(value !== undefined && { value }),
})
export const get = (room: DurableRoom, who: Identity, request: CommandRequest) =>
  room.exchange('customer', { ...who, version: 2, kind: 'lookup', request })

export function durablePlan(
  source: 'manual' | 'virtual' | 'realtime' = 'manual',
  combat = false,
  policy: Network = combat ? duel(false, [8, 10]) : counter(),
) {
  const fragment = roomFragment('saved', {
    version: 1,
    rooms: [
      {
        id: 'persistent',
        world: 'Game',
        owner: 'worldRuntime',
        driver: { kind: source, source },
        publish: { replication: 'policy', after: 'step' },
        recovery: 'durable',
        commands: { version: 2, boundary: 'beforeStep', history: 8 },
        ...(combat
          ? {
              timing: {
                seats: ['left', 'right'],
                decisionSteps: 12,
                levels: [{ action: 'move', neutral: 0, holdSteps: 2 }],
                simultaneous: [{ actions: ['fireAda', 'fireBo'], resolve: 'duelHit' }],
              },
            }
          : source !== 'manual'
            ? { timing: { seats: ['customer'] } }
            : {}),
      },
    ],
  })
  return take(
    compileHosting(
      fragment,
      { version: 1, definitions: [{ id: 'Game', game: policy.game, clock: { source, hz: 120 } }] },
      { policy },
    ),
  )
}
export async function stocktake(room: DurableRoom) {
  const client = replica('Ada')
  take(client.accept(take(await room.poll('customer', 'Ada')).packet))
  return [stock, cash, items].map((field) => client.read(field))
}
