import type { CycleFacts, PlanFacts } from './facts'
import type { CycleState } from './types'
import type { Id } from '../ir/types'

type Dependencies = Map<CycleFacts, Set<CycleFacts>>
const topology = new WeakMap<PlanFacts, Dependencies>()

// A dependency in the current release is different from reading history. Compute this
// once per plan, since even the first pass of a cycle need not read its inputs.
function graph(facts: PlanFacts): Dependencies {
  const known = topology.get(facts)
  if (known) return known
  const edges: Dependencies = new Map()
  for (const pass of facts.passes) {
    const reader = pass.cycle
    if (reader?.cycle.update.kind !== 'frequency') continue
    for (const source of [...pass.reads, ...pass.sources, pass.depthRead]) {
      if (!source || source.read.previous !== undefined) continue
      const writer = source.resource.cycle
      if (writer?.cycle.update.kind !== 'frequency' || writer === reader) continue
      if (!edges.has(writer)) edges.set(writer, new Set())
      if (!edges.has(reader)) edges.set(reader, new Set())
      edges.get(reader)!.add(writer)
    }
  }
  // Interleaved cycles without a topological order retain ordinary pacing.
  const sorted: Dependencies = new Map()
  for (let previous = -1; previous !== sorted.size;) {
    previous = sorted.size
    for (const [cycle, inputs] of edges)
      if (!sorted.has(cycle) && [...inputs].every((parent) => sorted.has(parent)))
        sorted.set(cycle, inputs)
  }
  topology.set(facts, sorted)
  return sorted
}

/** Assign linked periodic jobs to their existing budget slots. A reader in progress
 * must release its inputs before another version of those inputs can be published. */
export function orderPeriodic(
  facts: PlanFacts,
  states: ReadonlyMap<Id, CycleState>,
  queue: CycleFacts[],
) {
  const links = graph(facts)
  const rank = new Map(Array.from(links.keys(), (cycle, index) => [cycle, index]))
  const jobs = queue.filter((job) => links.has(job))
  const state = (job: CycleFacts) => states.get(job.cycle.id)!
  jobs.sort((a, b) => {
    const x = state(a),
      y = state(b)
    const order = rank.get(a)! - rank.get(b)!
    return (
      Number(!!x.completed) - Number(!!y.completed) ||
      Number(y.part > 0) - Number(x.part > 0) ||
      (x.part > 0 ? -order : y.waiting - x.waiting || order)
    )
  })
  const earlier = new Map<CycleFacts, CycleFacts[]>()
  let index = 0
  for (let i = 0; i < queue.length; i++) {
    if (!links.has(queue[i])) continue
    const job = jobs[index++]
    queue[i] = job
    earlier.set(
      job,
      [...links.get(job)!].filter((source) => earlier.has(source)),
    )
  }
  return earlier
}
