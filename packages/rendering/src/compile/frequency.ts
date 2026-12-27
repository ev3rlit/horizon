import type { Id } from '../ir/types'
import type { CycleFacts, PlanFacts } from './facts'
import type { CycleDecision, CycleState } from './types'

/** Only includes producers of the same or an earlier release. */
export type FrequencyOrder = ReadonlyMap<CycleFacts, readonly CycleFacts[]>

/** Reorder only slots occupied by linked frequency cycles. A previous-frame read
 * is not a dependency on a new result. Plain and shared work stay in their own phase. */
export function orderFrequencies(
  facts: PlanFacts,
  selected: ReadonlyMap<Id, CycleDecision>,
  states: ReadonlyMap<Id, CycleState>,
  queue: CycleFacts[],
  release: (item: CycleFacts) => number,
): FrequencyOrder {
  const linked = new Map<CycleFacts, Set<CycleFacts>>()
  const include = (cycle: CycleFacts) => {
    if (!linked.has(cycle)) linked.set(cycle, new Set())
    return linked.get(cycle)!
  }
  const eligible = (c: CycleFacts | null): c is CycleFacts =>
    c?.cycle.update.kind === 'frequency' && selected.has(c.cycle.id)
  for (const pass of facts.passes) {
    const reader = pass.cycle
    if (!eligible(reader)) continue
    for (const access of [...pass.reads, ...pass.sources, pass.depthRead]) {
      if (!access || access.read.previous !== undefined) continue
      const source = access.resource.cycle
      if (!eligible(source) || source === reader) continue
      include(reader).add(source)
      include(source)
    }
  }

  // Pass order need not be cycle order: a reader's first pass may be independent.
  // Interleaved cycles without a producer-first order keep the paced policy.
  const rank = new Map<CycleFacts, number>()
  for (;;) {
    const before = rank.size
    for (const [cycle, sources] of linked)
      if (!rank.has(cycle) && [...sources].every((s) => rank.has(s))) rank.set(cycle, rank.size)
    if (rank.size === before) break
  }

  const state = (item: CycleFacts) => states.get(item.cycle.id)!
  const active = (item: CycleFacts) => state(item).part > 0
  const ordered = queue
    .filter((c) => rank.has(c))
    .sort(
      (a, b) =>
        Number(!state(b).completed) - Number(!state(a).completed) ||
        Number(active(b)) - Number(active(a)) ||
        // Finish a pinned reader before trying to publish its producer again.
        // For new work compare releases, not budget waits. A split can finish
        // exactly on its next release without having waited for the budget.
        (active(a)
          ? rank.get(b)! - rank.get(a)!
          : release(a) - release(b) || rank.get(a)! - rank.get(b)!),
    )
  let slot = 0
  for (let i = 0; i < queue.length; i++) if (rank.has(queue[i])) queue[i] = ordered[slot++]

  const dependencies = new Map<CycleFacts, CycleFacts[]>()
  for (const item of ordered)
    dependencies.set(
      item,
      [...linked.get(item)!].filter((source) => dependencies.has(source)),
    )
  return dependencies
}
