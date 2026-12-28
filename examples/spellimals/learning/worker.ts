import { threadId } from 'node:worker_threads'
import { z } from 'zod'
import { err, issue, ok } from 'everlight-engine/result'
import type { ResidentRoom, WorkerRoomFactory } from 'everlight-engine/hosting/workers'
import { createLease, type JourneyEvent } from './task'
import { observeRoom } from './spectator'

const control = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('reset'), seed: z.uint32() }),
  z.strictObject({
    kind: z.literal('step'),
    episode: z.uint32().positive(),
    previousDecision: z.uint32(),
    action: z.uint32(),
  }),
])
export type Control = z.infer<typeof control>
export type Reply = {
  episode: number
  decision: number
  threadId: number
  event: JourneyEvent
}

const denied = () => err(issue('hosting.authority', { kind: 'rejection' }))

// The training host exclusively owns the room. A controller cannot join as a gameplay seat.
export function resident(view?: string): ResidentRoom {
  let episode = 0
  let decision = 0
  let busy = false
  let closed = false
  let isolated = false
  let terminal = true
  let latest: JourneyEvent | undefined
  const observer = view ? observeRoom(view, () => episode) : undefined
  const lease = createLease((event) => {
    if (latest) throw Error('multiple results for one choice')
    latest = event
  }, observer?.tick)

  async function run(command: Control, maxSteps: number) {
    latest = undefined
    if (command.kind === 'reset') {
      episode++
      decision = 0
      await lease.reset(command.seed)
    } else {
      await lease.step([command.action])
      decision++
    }
    // The control path does not meter game steps. Check preparation battles as well.
    const event = latest as JourneyEvent | undefined
    if (
      !event ||
      event.verdict.frame > maxSteps ||
      event.point.ticks > maxSteps ||
      event.round !== decision + 1
    ) {
      throw Error('invalid battle boundary')
    }
    terminal = event.round === 5
    return { episode, decision, threadId, event } satisfies Reply
  }

  return {
    join: denied,
    exchange: denied,
    poll: denied,
    revoke: denied,
    pressure: () => ({ pending: Number(busy), outputs: 0 }),
    async control(input, budget) {
      if (busy || closed || isolated) return denied()
      const parsed = control.safeParse(input)
      if (!parsed.success) return err(issue('hosting.invalid'))
      const cmd = parsed.data
      if (
        cmd.kind === 'reset'
          ? !terminal
          : terminal || cmd.episode !== episode || cmd.previousDecision !== decision
      )
        return err(issue('hosting.stale'))
      busy = true
      try {
        return ok(await run(cmd, budget.maxSteps))
      } catch (error) {
        isolated = true
        throw error
      } finally {
        busy = false
        latest = undefined
      }
    },
    close() {
      if (!closed) {
        observer?.close()
        lease.close()
      }
      closed = true
      return ok(undefined)
    },
  }
}

export const openWorkerRoom: WorkerRoomFactory = ({ type, recovery, mode, data }) =>
  type === 'spellimals' && recovery === 'volatile' && mode === 'create'
    ? ok(resident(typeof data === 'string' ? data : undefined))
    : err(issue('hosting.unsupported'))
