import { z } from 'zod'
import { freeze, walkData } from '../declarations.js'
import { id, qualifiedId } from '../identifier.js'
import { EngineFault, issue } from '../result.js'
import type { WorldPlan } from './index.js'
import type { WorldPool } from './pool.js'
import { readWorldReplay, worldReplaySchema, type ReplayResult } from './replay.js'
import { atSaveField, readWorldSnapshot, validateRestore } from './snapshot.js'

const resources = z.array(qualifiedId(0)).max(256).default([])
export const evaluationSchema = z.strictObject({
  id,
  replay: worldReplaySchema,
  access: z.strictObject({ reads: resources, writes: resources, effects: resources }).prefault({}),
})
export type WorldEvaluation = z.input<typeof evaluationSchema>
type Job = z.output<typeof evaluationSchema>
export type WorldRun = Readonly<{
  id: string
  thread: number
  slot: number
  elapsedMs: number
  computeMs: number
  reused: boolean
  reusedSnapshot: boolean
}>
export type EvaluationReport = Readonly<{ elapsedMs: number; results: ReplayResult[]; runs: WorldRun[] }>

export function cancelled() {
  return new EngineFault(issue('world.cancelled', { kind: 'cancelled', phase: 'effect' }))
}

/** All gameplay writes belong to the private branch. Declarations below
 * describe additional host resources. Any shared hazard or external effect
 * is a barrier. Preserve declaration order on both sides of that barrier. */
function sequential(jobs: Job[]) {
  const writes = new Map<string, number>(),
    reads = new Map<string, number>()
  for (const { access } of jobs) {
    for (const key of new Set(access.writes)) writes.set(key, (writes.get(key) ?? 0) + 1)
    for (const key of new Set(access.reads)) reads.set(key, (reads.get(key) ?? 0) + 1)
  }
  return ({ access: { effects, reads: inputs, writes: outputs } }: Job) =>
    effects.length > 0 ||
    outputs.some(
      (key) => writes.get(key)! > 1 || (reads.get(key) ?? 0) > Number(inputs.includes(key)),
    ) ||
    inputs.some((key) => (writes.get(key) ?? 0) > Number(outputs.includes(key)))
}

export async function evaluateWorlds(
  plan: WorldPlan,
  source: unknown,
  input: readonly WorldEvaluation[],
  options: { pool?: WorldPool; signal?: AbortSignal } = {},
): Promise<EvaluationReport> {
  const start = performance.now()
  const { pool, signal } = options
  if (signal?.aborted) throw cancelled()
  const saved = freeze(readWorldSnapshot(source))
  validateRestore(plan, plan.definition(saved.definition), saved)
  walkData(input, { nodes: 4000000, depth: 12 })
  const jobs = evaluationSchema.array().min(1).max(4096).parse(input)
  const ids = new Set<string>()
  for (const [i, job] of jobs.entries()) {
    if (ids.has(job.id)) throw new EngineFault(issue('world.duplicate', { path: [i, 'id'] }))
    ids.add(job.id)
    atSaveField([i, 'replay'], () => readWorldReplay(job.replay))
  }
  const serial = sequential(jobs)
  const results: ReplayResult[] = [],
    runs: WorldRun[] = []
  const release = pool?.reserve()
  const local = plan.create()
  try {
    for (let i = 0; i < jobs.length;) {
      if (signal?.aborted) throw cancelled()
      if (!pool || serial(jobs[i])) {
        const { id, replay } = jobs[i++]
        const t = performance.now()
        results.push(local.replay(saved, replay))
        const elapsedMs = performance.now() - t
        runs.push({
          id,
          thread: 0,
          slot: 0,
          reused: false,
          reusedSnapshot: false,
          elapsedMs,
          computeMs: elapsedMs,
        })
        continue
      }
      const tasks = []
      for (let slot = 0; slot < pool.size && i < jobs.length && !serial(jobs[i]); slot++) {
        const { id, replay } = jobs[i++]
        tasks.push(
          pool
            .run(slot, plan.ir, saved, replay, signal)
            .then(({ result, ...time }) => ({ result, run: { id, ...time } })),
        )
      }
      // Drain siblings even when one prediction failed. A lane must be idle
      // before its reservation can be reused for a new batch.
      const settled = await Promise.allSettled(tasks)
      for (const item of settled) {
        if (item.status === 'rejected') throw item.reason
        results.push(item.value.result)
        runs.push(item.value.run)
      }
    }
    return freeze({ results, runs, elapsedMs: performance.now() - start })
  } finally {
    local.close()
    release?.()
  }
}
