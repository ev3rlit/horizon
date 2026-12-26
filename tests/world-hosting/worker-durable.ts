import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { err, issue, ok } from '../../packages/engine/src/result'
import { compileHosting } from '../../packages/engine/src/hosting/index'
import type { WorkerRoomFactory } from '../../packages/engine/src/hosting/workers'
import { sqliteStore } from '../../packages/engine/src/persistence/sqlite'
import { shopDefinition, take } from './h2-fixed'
import { openWorkerRoom as memory } from './worker-game'

const { fragment, project, sale } = shopDefinition('manual')
const { timing: _timing, ...store } = fragment[0].rooms[0]
const plan = take(
  compileHosting([{ ...fragment[0], rooms: [{ ...store, recovery: 'durable' }] }], project, { sale }),
)
const location = z.strictObject({ file: z.string().min(1) })
export const openWorkerRoom: WorkerRoomFactory = async (spec, ctx) => {
  if (spec.recovery === 'volatile') return memory(spec, ctx)
  const { file } = location.parse(spec.data)
  const db = new DatabaseSync(file)
  try {
    const result = await plan.openDurable(spec.type, spec.roomId, {
      seed: 71,
      store: take(sqliteStore(db)),
      mode: spec.mode,
      maxOutputs: ctx.budget.outputs,
    })
    if (!result.ok) {
      db.close()
      return result
    }
    const room = result.value
    return ok({
      ...room,
      async pressure() {
        const s = take(await room.inspect())
        return {
          pending: s.participants.reduce((n, p) => n + p.acceptedThrough - p.finalizedThrough, 0),
          outputs: s.outbox.length,
        }
      },
      async control(op) {
        if (op === 'step') return room.step()
        if (op === 'inspect') return room.inspect()
        return err(issue('hosting.invalid'))
      },
      async close() {
        try {
          return await room.close()
        } finally {
          db.close()
        }
      },
    })
  } catch (error) {
    db.close()
    throw error
  }
}
