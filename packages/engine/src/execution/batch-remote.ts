import { badReceipt } from '../cpu/cleanup.js'
import type { CpuLease } from '../cpu/internal.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { asIssue, EngineFault } from '../result.js'
import type { ExecutionBatchSnapshot } from './batch-types.js'
import { executionBatchSnapshotSchema } from './batch-schema.js'
import { identical, type BatchPlan } from './batch-plan.js'
import {
  candidate,
  checkSnapshot,
  verify,
  type Computation,
  type LocalOwner,
  type Outcome,
} from './batch-owner.js'
import { keys, type Cursor, type validateRequests } from './batch-protocol.js'
import { reject } from './schema.js'
import type { ExecutionRequest } from './types.js'

type Saved = ExecutionBatchSnapshot['sessions'][number]
type Items = ReturnType<typeof validateRequests>

async function together<T>(calls: Promise<T>[]) {
  const results = await Promise.allSettled(calls)
  const failure = results.find((r) => r.status === 'rejected')
  if (failure) throw failure.reason
  return results.map((r) => (r as PromiseFulfilledResult<T>).value)
}

// Planning and installation use the identical ordered subset, including resume data.
export function installation(
  plan: BatchPlan,
  width: number,
  placement: 'sessions' | 'prepare',
  assignment?: readonly number[],
) {
  const { source, resume } = plan
  const lane = (index: number) => assignment?.[index] ?? index % width
  const groups = Array.from({ length: width }, (_, slot) =>
    [...plan.ids.values()].filter((i) => placement === 'prepare' || lane(i) === slot),
  )
  const packets = groups.map((indices, slot) => ({
    phase: 'install',
    placement,
    slot,
    width,
    source: { ...source, sessions: indices.map((i) => source.sessions[i]) },
    ...(resume && { resume: { ...resume, sessions: indices.map((i) => resume.sessions[i]) } }),
  }))
  return { lane, groups, packets }
}

export async function remoteBatch(
  plan: BatchPlan,
  lease: CpuLease,
  placement: 'sessions' | 'prepare',
  assignment?: readonly number[],
) {
  const width = lease.slots.length
  const slots = lease.slots.map((_, i) => i)
  const last = slots.map(() => 0)
  const { groups, lane, packets } = installation(plan, width, placement, assignment)
  const { source } = plan
  async function send<T>(slot: number, packet: unknown, signal?: AbortSignal): Promise<T> {
    try {
      return (await lease.call(slot, 'execution', packet, { signal })) as T
    } catch (error) {
      const problem = asIssue(error)
      if (signal?.aborted) reject('cancelled')
      if (problem.code === 'execution.workerExit' || problem.code === 'execution.workerClosed')
        reject('workerLost', [], { slot, code: problem.code })
      if (problem.code.startsWith('execution.')) throw new EngineFault(problem)
      reject('workerLost', [], { slot, code: problem.code })
    }
  }
  await together(
    slots.map(async (slot) => {
      const request = packets[slot]
      const subset = request.source
      const reply = await send(slot, request)
      if (
        !sameData(reply, {
          phase: 'install',
          placement,
          slot,
          width,
          adapter: source.adapter,
          scopes: subset.sessions.map((s) => s.scope),
        })
      )
        reject('workerProtocol')
    }),
  )

  return {
    async advance(items: Items, publication: number, signal: AbortSignal) {
      const outcomes: Outcome[] = Array(items.length)
      await together(
        slots.map(async (slot) => {
          const subset = items
            .filter((i) => lane(i.index) === slot)
            .map(({ request, ordinal }) => ({ request, ordinal }))
          if (!subset.length) return
          const reply = await send<{
            phase: string
            publication: number
            rows: (Outcome & { ordinal: number })[]
          }>(slot, { phase: 'advance', items: subset, previous: last[slot], publication }, signal)
          checkTree(reply)
          keys(reply, ['phase', 'publication', 'rows'])
          if (
            reply.phase !== 'advance' ||
            reply.publication !== publication ||
            !Array.isArray(reply.rows) ||
            reply.rows.length !== subset.length
          )
            reject('workerProtocol')
          const expected = new Set(subset.map((i) => i.ordinal))
          for (const item of reply.rows) {
            keys(item, ['ordinal', 'row', 'lastSeq', 'next'])
            if (!expected.delete(item.ordinal)) reject('workerProtocol')
            outcomes[item.ordinal] = item
          }
          last[slot] = publication
        }),
      )
      return outcomes
    },
    async prepare(
      owner: LocalOwner,
      request: ExecutionRequest,
      publication: number,
      signal: AbortSignal,
    ) {
      const job = owner.suspend(request)
      const results: Computation[] = []
      await together(
        slots.map(async (slot) => {
          const indices = [0, 1].filter((i) => i % width === slot)
          const packet = {
            phase: 'prepare',
            ticket: job.ticket,
            seq: job.seq,
            paths: indices.map((i) => plan.nodes[i].path),
            publication,
            previous: last[slot],
          }
          const reply = await send<typeof packet & { results: Computation[] }>(slot, packet, signal)
          const { results: received, ...header } = reply
          if (
            !sameData(header, packet) ||
            !Array.isArray(received) ||
            received.length !== indices.length
          )
            reject('workerProtocol')
          indices.forEach((producer, i) => {
            const step = candidate(plan, 0, job, producer)
            try {
              verify(plan, 0, step, received[i])
            } catch {
              reject('workerProtocol', [...step.path])
            }
            results[producer] = received[i]
          })
          last[slot] = publication
        }),
      )
      if (signal.aborted) reject('cancelled')
      return owner.complete(job, results[0], results[1])
    },
    async checkpoint(cursors: Cursor[], signal: AbortSignal) {
      const sessions: Saved[] = Array(cursors.length)
      await together(
        slots.map(async (slot) => {
          const packet = { phase: 'checkpoint', previous: last[slot] }
          const reply = await send<typeof packet & { sessions: Saved[] }>(slot, packet, signal)
          checkTree(reply)
          const { sessions: saved, ...header } = reply
          if (
            !sameData(header, packet) ||
            !executionBatchSnapshotSchema.shape.sessions.safeParse(saved).success ||
            saved.length !== groups[slot].length
          )
            reject('workerProtocol')
          groups[slot].forEach((index, i) => {
            const item = saved[i]
            const { scope, config } = source.sessions[index]
            if (
              !sameData(scope, item.scope) ||
              !identical(config, item.config) ||
              !sameData(scope, item.snapshot.scope) ||
              item.lastSeq !== cursors[index].seq ||
              !sameData(item.snapshot.document, source.document) ||
              !sameData(item.snapshot.registry, source.registry)
            )
              reject('workerProtocol')
            try {
              if (checkSnapshot(plan, item.snapshot, item.lastSeq) !== cursors[index].next)
                reject('workerProtocol')
            } catch {
              reject('workerProtocol', ['sessions', index, 'snapshot'])
            }
            sessions[index] = freeze(item)
          })
        }),
      )
      return sessions
    },
    async release(lastPublished?: number) {
      await together(
        slots.map(async (slot) => {
          const packet = { phase: 'release', previous: last[slot] }
          try {
            if (!sameData(await send(slot, packet), packet)) reject('workerProtocol')
          } catch (error) {
            if (lastPublished === undefined) throw error
            throw badReceipt(lease, slot, lastPublished, asIssue(error))
          }
        }),
      )
    },
  }
}
