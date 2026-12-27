import { parentPort, threadId } from 'node:worker_threads'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { err, issue, ok } from '../../packages/engine/src/result'
import { serveRoom } from '../../packages/engine/src/hosting/server-room'
import type { WorkerRoomFactory } from '../../packages/engine/src/hosting/workers'
import { shops, take } from './h2-fixed'

const controls = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('tick'), seq: z.int().positive(), atUs: z.int().nonnegative() }),
  z.strictObject({ kind: z.literal('drain') }),
  z.strictObject({ kind: z.literal('inspect') }),
  z.strictObject({ kind: z.literal('ack'), through: z.int().positive() }),
  z.strictObject({ kind: z.literal('hold'), ms: z.int().positive() }),
  z.strictObject({ kind: z.literal('exit') }),
  z.strictObject({ kind: z.literal('late'), address: z.unknown(), request: z.int().positive() }),
])

// The same factory supports the in-process server and the worker deployment.
export const openWorkerRoom: WorkerRoomFactory = ({ type, roomId, recovery }, { nowUs }) => {
  if (type !== 'store' || recovery !== 'volatile') return err(issue('hosting.unsupported'))
  const items: number[] = []
  let through = 0
  const group = shops(
    'virtual',
    {
      nowUs,
      onOutput: ({ output }) => {
        if (output.name === 'supplied') items.push(Number(output.value))
      },
    },
    [roomId],
  )
  const room = take(group.room(roomId))
  const adapter = serveRoom(room)
  const members = new Set<string>()
  return ok({
    ...adapter,
    async join(...args) {
      const joined = await adapter.join(...args)
      if (joined.ok) members.add(joined.value.scope.participantId)
      return joined
    },
    pressure() {
      let pending = 0
      for (const id of members) {
        const p = room.commands.inspect(id)
        if (p.ok) pending += p.value.acceptedThrough - p.value.finalizedThrough
      }
      return { pending, outputs: items.length - through }
    },
    async control(input, budget) {
      const parsed = controls.safeParse(input)
      if (!parsed.success) return err(issue('hosting.invalid'))
      const cmd = parsed.data
      switch (cmd.kind) {
        case 'tick':
          return group.sample(
            { source: 'virtual', seq: cmd.seq, atUs: cmd.atUs },
            { maxSteps: budget.maxSteps },
          )
        case 'drain':
          return group.drain({ maxSteps: budget.maxSteps })
        case 'ack':
          if (cmd.through < through || cmd.through > items.length) return err(issue('hosting.invalid'))
          through = cmd.through
          return ok(through)
        case 'hold':
          await delay(cmd.ms)
          return ok(nowUs())
        case 'late':
          // Deliver an earlier owner's result on the reused worker slot while a real request is active.
          parentPort!.postMessage({ address: cmd.address, request: cmd.request, result: ok('old') })
          return ok('current')
        case 'exit':
          process.exit(1)
        case 'inspect':
          return ok({
            thread: threadId,
            steps: take(group.inspect()).rooms[0].steps,
            outputs: items.slice(),
            through,
          })
      }
    },
    close() {
      return group.close()
    },
  })
}
