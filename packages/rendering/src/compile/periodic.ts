import type { CycleFacts, PlanFacts } from './facts'

type Link = readonly [reader: CycleFacts, producer: CycleFacts]
const topology = new WeakMap<PlanFacts, readonly Link[]>()

/** Cache only plan edges. Phase selection, rate changes and pending reads vary by frame. */
export function periodicLinks(facts: PlanFacts): readonly Link[] {
  const known = topology.get(facts)
  if (known) return known
  const links: Link[] = []
  for (const pass of facts.passes) {
    const reader = pass.cycle
    if (reader?.cycle.update.kind !== 'frequency') continue
    for (const source of [...pass.reads, ...pass.sources, pass.depthRead]) {
      if (!source || source.read.previous !== undefined) continue
      const writer = source.resource.cycle
      if (writer?.cycle.update.kind !== 'frequency' || writer === reader) continue
      links.push([reader, writer])
    }
  }
  topology.set(facts, links)
  return links
}
