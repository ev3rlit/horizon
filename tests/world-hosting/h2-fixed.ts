// Run with node --import tsx tests/world-hosting/h2-fixed.ts
import { hosting } from '../../packages/engine/src/public'
import type { Result } from '../../packages/engine/src/result'
import { counter } from '../network-counter'

export function take<T>(r: Result<T>) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}

export function shopDefinition(source: 'virtual' | 'manual' | 'realtime') {
  const sale = counter()
  const fragment = hosting.roomFragment('stores', {
    version: 1,
    rooms: [
      {
        id: 'store',
        world: 'Shop',
        owner: 'worldRuntime',
        driver: { source, kind: source },
        publish: { replication: 'sale', after: 'step' },
        recovery: 'volatile',
        commands: { version: 2, boundary: 'beforeStep', history: 64 },
        timing: { seats: ['customer'] },
      },
    ],
  })
  const project = {
    version: 1,
    definitions: [{ id: 'Shop', game: sale.game, clock: { source, hz: 120 } }],
  }
  return { fragment, project, sale }
}

export function shops(
  source: 'virtual' | 'manual' | 'realtime',
  options: hosting.GroupOptions = {},
  ids = ['North', 'South'],
) {
  const { fragment, project, sale } = shopDefinition(source)
  const plan = take(hosting.compileHosting(fragment, project, { sale }))
  return take(
    plan.openGroup(
      ids.map((roomId) => ({ type: 'store', roomId, seed: 71 })),
      options,
    ),
  )
}

export function buy(
  { scope, epoch }: hosting.CommandConnection,
  sequence: number,
  value: number,
): hosting.CommandRequest {
  return { version: 2, kind: 'submit', scope, epoch, sequence, id: 'buy', value }
}

export function purchasePair(order = ['North', 'South'], slices = 1, cap?: number) {
  let now = 0
  const group = shops('virtual', { nowUs: () => now }, order)
  try {
    const buyers = order.map((id) => {
      const room = take(group.room(id))
      const client = take(room.commands.join('customer', 'Ada'))
      const viewer = take(room.watch('customer', 'Ada'))
      const order = buy(client, 1, 2)
      take(client.exchange(order))
      take(client.exchange(order))
      return { room, client, viewer }
    })
    for (let seq = 1; seq <= slices; seq++) {
      now = Math.round((seq * 100000) / slices)
      take(
        group.sample({ seq, source: 'virtual', atUs: now }, cap === undefined ? {} : { maxSteps: cap }),
      )
      for (const { viewer } of buyers) take(viewer.poll())
    }
    for (const { client } of buyers) take(client.exchange(buy(client, 2, 1)))
    take(group.drain())
    now = 108333
    take(group.sample({ seq: slices + 1, source: 'virtual', atUs: now }))
    return buyers.map(({ room }) => take(room.control.record()))
  } finally {
    take(group.close())
  }
}

if (import.meta.main) {
  const tapes = purchasePair(['North', 'South'], 1, 2)
  const manual = shops('manual')
  try {
    for (const tape of tapes) {
      const room = take(manual.room(tape.roomId))
      const trace = take(room.control.replay(tape))
      console.log(
        tape.roomId,
        trace.steps.length,
        trace.steps.flatMap((s) => s.outputs.map((o) => [s.inputUs, o.name, o.value])),
        trace.steps.at(-1)?.values,
      )
    }
  } finally {
    take(manual.close())
  }
}
