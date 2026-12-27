import { isDeepStrictEqual } from 'node:util'
import {
  trainingSessions,
  type TrainingBatch,
  type TrainingSessions,
  type TrainingToken,
} from 'everlight-engine/hosting'
import { roomWorkers, type WorkerAddress, type WorkerRoom } from 'everlight-engine/hosting/workers'
import { err, issue, type Result } from 'everlight-engine/result'
import { space } from './task'
import { spectators } from './spectator'
import { resident, type Control, type Reply } from './worker'

const limits = { capacity: 4, maxRows: 4, history: 16 }
const maxSteps = 2100
let nextRoom = 0

export type RecordRow = {
  session: string
  request: number
  slot: string
  token: TrainingToken
  previous: TrainingToken
  address?: WorkerAddress
  threadId: number
  event: Reply['event']
  recoveryOf?: string
}
type Options = {
  serial?: boolean
  frames?: string
  record?: (row: RecordRow) => void
  attempt?: (data: object) => void
  drop?: number
}

export function take<T>(result: Result<T>): T {
  if (!result.ok) throw Error(result.error.code)
  return result.value
}

type Pending = Reply & { address?: WorkerAddress; previous: TrainingToken }
type Owner = {
  pending: Map<string, Pending>
  frontier: Map<string, TrainingToken>
  releases: Promise<void>[]
  closing?: Promise<Result<boolean>>
  recoveryOf?: string
  replay?: (row: RecordRow) => void
}

/** The registry owns wire tokens. Room addresses never cross the training RPC. */
export function createHost({ serial = false, record, attempt, drop = 0, frames }: Options = {}) {
  const display = frames && !serial ? spectators(frames) : undefined
  const rooms = serial
    ? undefined
    : roomWorkers({
        size: 2,
        limits: { roomsPerWorker: 2, maxSteps },
        program: new URL('./worker.mjs', import.meta.url),
      })
  const owners = new Map<string, Owner>()
  const latest = new Map<string, object>()
  const released = new Map<string, Map<string, TrainingToken>>()
  const stats = { leases: 0, transitions: 0, preparations: 0, tailResets: 0, replays: 0, traceErrors: 0 }
  let stopping: Promise<void> | undefined
  let sequence = 0
  let dropped = false

  // A failed evidence sink must never turn a committed batch into another step.
  function save<T>(sink: ((data: T) => void) | undefined, row: T) {
    try {
      sink?.(row)
    } catch {
      stats.traceErrors++
    }
  }
  const evidenceError = () => err(issue('training.evidence'))

  function acquire(session: string, slot: string) {
    const owner: Owner = owners.get(session) ?? { pending: new Map(), frontier: new Map(), releases: [] }
    owners.set(session, owner)
    stats.leases++
    const local = rooms ? undefined : resident()
    let room: WorkerRoom | undefined
    let viewer: ReturnType<NonNullable<typeof display>['bind']>
    let expected: { episode: number; decision: number } | undefined
    let token = { slot, generation: 0, episode: 0, decision: 0 }

    async function execute(command: Control) {
      try {
        const previous = token
        const reset = command.kind === 'reset'
        const episode = previous.episode + Number(reset)
        const decision = reset ? 0 : previous.decision + 1
        expected = { episode, decision }
        if (!room && rooms) {
          if (!owner.recoveryOf) {
            viewer = display?.bind(
              slot,
              (e, d) =>
                !!room &&
                rooms.current(room.address) &&
                owners.get(session) === owner &&
                expected?.episode === e &&
                expected.decision === d,
            )
          }
          room = take(
            await rooms.open({
              roomId: 'S' + ++nextRoom,
              type: 'spellimals',
              mode: 'create',
              recovery: 'volatile',
              ...(viewer && { data: viewer.name }),
            }),
          )
        }
        const output = local
          ? await local.control(command, { maxSteps, pending: 1, outputs: 1 })
          : await room!.control(command)
        const reply = take(output) as Reply
        if (
          (room && !rooms!.current(room.address)) ||
          owners.get(session) !== owner ||
          reply.episode !== episode ||
          reply.decision !== decision ||
          (reset ? reply.event.seed !== command.seed : reply.event.action !== command.action)
        )
          throw Error('unowned result')
        token = { slot, generation: episode, episode, decision }
        owner.pending.set(slot, { ...reply, address: room?.address, previous })
        return reply.event.point
      } catch (error) {
        expected = undefined
        save(attempt, {
          method: 'fault',
          session,
          slot,
          token,
          command,
          address: room?.address,
          error: String(error),
        })
        throw error
      }
    }

    return {
      reset: (seed: number) => execute({ kind: 'reset', seed }),
      step: ([action]: readonly number[]) =>
        execute({
          kind: 'step',
          episode: token.episode,
          previousDecision: token.decision,
          action,
        }),
      close() {
        viewer?.close()
        owner.releases.push(
          (async () => {
            if (local) take(await local.close())
            if (room && rooms!.current(room.address)) {
              const result = await room.close()
              if (!result.ok && result.error.code !== 'hosting.stale') throw Error(result.error.code)
            }
            stats.leases--
          })(),
        )
      },
    }
  }

  const registry = take(trainingSessions(space, limits, acquire))

  // A confirmed token consumes exactly one pending result. A retained response has
  // no matching pending token, even if replayed during a newer request.
  function publish({ session, request, rows }: TrainingBatch) {
    const owner = owners.get(session)
    if (!owner) return
    for (const row of rows) {
      if (!('point' in row)) continue
      const token = row.token
      const slot = token.slot
      const pending = owner.pending.get(slot)
      if (!pending || pending.episode !== token.episode || pending.decision !== token.decision) continue
      owner.pending.delete(slot)
      owner.frontier.set(slot, token)
      const { address, threadId, event, previous } = pending
      const item = { session, request, slot, token, previous, threadId, address, event }
      if (owner.recoveryOf) {
        stats.replays++
        const copy = { ...item, recoveryOf: owner.recoveryOf }
        save(record, copy)
        owner.replay?.(copy)
        continue
      }
      if (token.decision) stats.transitions++
      else if (event.tailReset) stats.tailResets++
      else stats.preparations++
      save(record, item)
      if (stats.traceErrors) continue
      // Keep display data only. No command authority, policy vectors or result queue.
      const { seed, round, log, verdict, choice, action, party } = event
      latest.delete(slot)
      if (latest.size === limits.capacity) latest.delete(latest.keys().next().value!)
      latest.set(slot, {
        sequence: ++sequence,
        slot,
        threadId,
        token,
        event: { seed, round, log, verdict, choice, action, party },
      })
    }
  }

  function drive<T extends { request: number }>(
    method: string,
    run: (input: T) => Promise<Result<TrainingBatch>>,
  ) {
    return async (input: T) => {
      if (stats.traceErrors) return evidenceError()
      const start = performance.now()
      const result = await run(input)
      if (result.ok && result.value.status === 'completed') publish(result.value)
      const lose =
        !dropped &&
        method === 'stepBatch' &&
        input?.request === drop &&
        result.ok &&
        result.value.status === 'completed'
      save(attempt, { method, input, result, lost: lose, elapsedMs: performance.now() - start })
      if (stats.traceErrors) return evidenceError()
      if (lose) {
        dropped = true
        throw Error('injected response loss after commit')
      }
      return result
    }
  }

  const sessions: TrainingSessions = {
    openSession(input) {
      if (stats.traceErrors) return evidenceError()
      if (stopping) return err(issue('training.session'))
      if (Array.isArray(input?.slots) && stats.leases + input.slots.length > limits.capacity)
        return err(issue('training.capacity'))
      return registry.openSession(input)
    },
    resetBatch: drive('resetBatch', registry.resetBatch),
    stepBatch: drive('stepBatch', registry.stepBatch),
    getResult(input) {
      const result = registry.getResult(input)
      save(attempt, { method: 'getResult', input, result })
      return stats.traceErrors ? evidenceError() : result
    },
    closeSession(session) {
      const owner = owners.get(session)
      if (!owner) return registry.closeSession(session)
      return (owner.closing ??= (async () => {
        const result = await registry.closeSession(session)
        const releases = await Promise.allSettled(owner.releases)
        const failures = releases.filter((r) => r.status === 'rejected')
        owners.delete(session)
        if (failures.length) {
          save(attempt, { method: 'close', session, errors: failures.map((r) => String(r.reason)) })
          return err(issue('training.release'))
        }
        if (result.ok && result.value && !owner.recoveryOf) {
          if (released.size === limits.history) released.delete(released.keys().next().value!)
          released.set(session, owner.frontier)
        }
        return result
      })())
    },
  }

  // Replay an acknowledged prefix only, into a new session. This is not PPO resume.
  async function recover(records: readonly RecordRow[]) {
    const source = records[0]?.session
    const expected = released.get(source)
    if (!expected || records.some((r) => r.session !== source || r.recoveryOf))
      throw Error('close the original session before recovery')
    const slots = Array.from(new Set(records.map((r) => r.slot)))
    const { session, tokens: initial } = take(sessions.openSession({ space, slots }))
    const tokens = [...initial]
    const owner = owners.get(session)!
    owner.recoveryOf = source
    let received: RecordRow | undefined
    owner.replay = (r) => {
      received = r
    }
    let request = 0
    try {
      // The replay sink may append to the same in-memory log.
      for (const row of records.slice()) {
        const index = slots.indexOf(row.slot)
        const token = tokens[index]
        if (!isDeepStrictEqual(row.previous, token)) throw Error('missing confirmed input')
        const query = { session, request: ++request }
        const result =
          row.token.decision === 0
            ? await sessions.resetBatch({ ...query, rows: [{ token, seed: row.event.seed }] })
            : await sessions.stepBatch({ ...query, rows: [{ token, actions: [row.event.action!] }] })
        const out = take(result).rows[0]
        if (
          !out ||
          !('point' in out) ||
          !isDeepStrictEqual(out.token, row.token) ||
          !received ||
          !isDeepStrictEqual(received.event, row.event)
        )
          throw Error(`recovery mismatch: ${row.slot}/${row.request}`)
        tokens[index] = out.token
      }
      if (!isDeepStrictEqual(owner.frontier, expected)) throw Error('incomplete confirmed prefix')
      delete owner.recoveryOf
      delete owner.replay
      return { session, tokens, request }
    } catch (error) {
      await sessions.closeSession(session)
      throw error
    }
  }

  return {
    sessions,
    recover,
    terminate: (worker: number) => rooms?.terminate(worker),
    snapshot: () => structuredClone({ sequence, rows: Array.from(latest.values()) }),
    inspect: () => ({
      ...stats,
      sessions: owners.size,
      rooms: 0,
      workers: 0,
      outstanding: 0,
      ...rooms?.inspect(),
    }),
    close() {
      return (stopping ??= (async () => {
        try {
          const results = await Promise.all(Array.from(owners.keys(), sessions.closeSession))
          for (const result of results) take(result)
        } finally {
          await rooms?.close()
        }
      })())
    },
  }
}
