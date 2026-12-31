import { z } from 'zod'
import { cpuTransfer, registerExecutionHandler, type CpuHandler } from '../cpu/endpoint.js'
import { checkTree, sameData } from '../declarations.js'
import { candidate, compute, openOwners, type LocalOwner } from './batch-owner.js'
import { batchPlan, preparePair, register, type BatchPlan } from './batch-plan.js'
import { batchRequestRowSchema } from './batch-schema.js'
import { reject, scopeSchema } from './schema.js'
import type { ExecutionAdapter, ExecutionBatchSource, ExecutionBatchSnapshot } from './batch-types.js'

const number = z.int().nonnegative()
const path = z.array(z.string().min(1)).min(1)
const prior = { previous: number }
const advance = { ...prior, publication: number.positive() }
const ticket = z.strictObject({
  scope: scopeSchema,
  clock: z.string(),
  at: number,
  run: number.positive(),
  attempt: number.positive(),
  path,
})
const protocol = z.discriminatedUnion('phase', [
  z.strictObject({
    phase: z.literal('install'),
    placement: z.enum(['sessions', 'prepare']),
    source: z.custom<ExecutionBatchSource>(),
    resume: z.custom<ExecutionBatchSnapshot>().optional(),
    slot: number,
    width: number.positive().max(16),
  }),
  z.strictObject({
    phase: z.literal('advance'),
    ...advance,
    items: z
      .array(z.strictObject({ ordinal: number, request: batchRequestRowSchema }))
      .min(1)
      .max(64),
  }),
  z.strictObject({
    phase: z.literal('prepare'),
    ...advance,
    ticket,
    seq: number.positive(),
    paths: z.array(path).min(1).max(2),
  }),
  z.strictObject({ phase: z.literal('checkpoint'), ...prior }),
  z.strictObject({ phase: z.literal('release'), ...prior }),
])

/** Install one execution/1 endpoint on a CPU worker. Register the same adapters as the host. */
export function executionWorker(adapters: readonly ExecutionAdapter[]): CpuHandler {
  const find = register(adapters)
  let installed:
    { plan: BatchPlan; owners: Map<number, LocalOwner>; producers: number[]; last: number } | undefined
  return registerExecutionHandler((message: unknown) => {
    checkTree(message)
    const packet = protocol.safeParse(message)
    if (!packet.success) reject('workerProtocol')
    const p = packet.data
    if (p.phase === 'install') {
      if (installed || p.slot >= p.width) reject('workerProtocol')
      const plan = batchPlan(find, p.source, p.resume)
      const split = p.placement === 'prepare'
      if (split) {
        if (plan.ids.size !== 1 || p.width > 2) reject('workerProtocol')
        preparePair(plan.nodes)
      }
      const producers = split ? [0, 1].filter((i) => i % p.width === p.slot) : []
      const owners = openOwners(plan, split ? [] : [...plan.ids.values()], false)
      installed = { plan, owners, producers, last: 0 }
      return {
        phase: p.phase,
        adapter: plan.source.adapter,
        scopes: plan.source.sessions.map((s) => s.scope),
        placement: p.placement,
        slot: p.slot,
        width: p.width,
      }
    }
    if (!installed || p.previous !== installed.last) reject('workerProtocol')
    const { owners, plan, producers } = installed
    if (p.phase === 'release') {
      for (const owner of owners.values()) owner.dispose()
      installed = undefined
      return p
    }
    if (p.phase === 'checkpoint') {
      if (producers.length) reject('workerProtocol')
      return { ...p, sessions: [...owners.values()].map((o) => o.save()) }
    }
    if (p.publication <= p.previous) reject('workerProtocol')
    installed.last = p.publication
    if (p.phase === 'advance') {
      const seen = new Set<number>()
      const rows = p.items.map(({ ordinal, request }) => {
        const index = plan.ids.get(request.scope.id)
        if (index === undefined || seen.has(index) || !owners.has(index)) reject('workerProtocol')
        seen.add(index)
        return { ordinal, ...owners.get(index)!.run(request) }
      })
      return { phase: p.phase, publication: p.publication, rows }
    }
    const { scope } = plan.source.sessions[0]
    if (
      !sameData(p.ticket.scope, scope) ||
      p.ticket.clock !== plan.clock ||
      !sameData(p.ticket.path, plan.nodes[0].path) ||
      p.seq !== p.ticket.run ||
      !sameData(
        p.paths,
        producers.map((i) => plan.nodes[i].path),
      )
    )
      reject('workerProtocol')
    const transfer: ArrayBuffer[] = []
    const results = producers.map((i) => {
      const { result, transfers } = compute(plan, 0, candidate(plan, 0, p, i))
      transfer.push(...transfers)
      return result
    })
    return cpuTransfer({ ...p, results }, transfer)
  })
}
