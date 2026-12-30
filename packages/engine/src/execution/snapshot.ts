import { z } from 'zod'
import { occurrences, phaseAt, type Frequency } from '../chrono/frequency.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import type { Graph } from './link.js'
import type { ClockState, Lane } from './lane.js'
import { reject, requestSchema, scopeSchema, sourcesSchema, stampSchema } from './schema.js'
import type { Bindings, ExecutionSnapshot, Scope, Stamp } from './types.js'

const natural = z.int().nonnegative()
const tick = z.int().min(-1)
export const stateSchema = z.strictObject({
  stopped: z.boolean(),
  paused: z.array(z.string()),
  sources: sourcesSchema,
  clocks: z.array(
    z.strictObject({
      clock: z.string(),
      request: requestSchema.nullable(),
      done: z.boolean(),
      position: tick,
      counters: z.array(z.strictObject({ run: natural, last: tick, due: natural, phase: natural })),
      history: z.array(z.array(stampSchema)),
    }),
  ),
})

export function save(
  graph: Graph,
  bindings: Bindings,
  lanes: Map<string, Lane>,
  paused: Set<string>,
  stopped: boolean,
): ExecutionSnapshot {
  const clocks: ClockState[] = []
  for (const lane of lanes.values()) {
    if (lane.active || lane.attempt > 1 || lane.blocked) reject('pending')
    clocks.push(lane.state)
  }
  const state = stateSchema.parse({ clocks, paused: [...paused], stopped, sources: bindings.sources })
  return freeze({
    version: 1,
    scope: bindings.scope,
    document: graph.document,
    registry: graph.registry,
    state,
  })
}

function rebased(saved: Scope, current: Scope, source: boolean) {
  if (
    saved.id !== current.id ||
    saved.generation > current.generation ||
    (!source && saved.generation === current.generation)
  )
    reject('generation')
}

/** Worker checkpoints must meet the same grid invariants before publication as on restore. */
export function checkCounter(
  lane: ClockState,
  index: number,
  rate: Frequency | undefined,
  stopped: boolean,
) {
  const { run, last, due, phase } = lane.counters[index]
  if (last > lane.position || (run === 0) !== (last === -1)) reject('snapshot')
  if (!rate) {
    if (due !== 0 || phase !== 0) reject('snapshot')
    return
  }
  // For stopped turns, later nodes at the terminal instant may not have run.
  const count = occurrences(rate, lane.position)
  if (
    (!stopped && run !== count) ||
    run > count ||
    occurrences(rate, last) !== run ||
    (run > 0 && occurrences(rate, last - 1) !== run - 1) ||
    occurrences(rate, due) !== run + 1 ||
    occurrences(rate, due - 1) !== run ||
    phaseAt(rate, due) !== phase
  )
    reject('snapshot')
}

/** Restore only committed counters and input history. The owner restores its values separately. */
export function restore(graph: Graph, bindings: Bindings, saved: ExecutionSnapshot) {
  checkTree(saved)
  if (
    !saved ||
    !scopeSchema.safeParse(saved.scope).success ||
    saved.version !== 1 ||
    !sameData(saved.document, graph.document) ||
    !sameData(saved.registry, graph.registry)
  )
    reject('snapshot')
  rebased(saved.scope, bindings.scope, false)
  const parsed = stateSchema.safeParse(saved.state)
  if (!parsed.success) reject('snapshot')
  const data = parsed.data
  if (
    data.clocks.length !== graph.clocks.size ||
    new Set(data.clocks.map((c) => c.clock)).size !== data.clocks.length ||
    data.paused.some((g) => !graph.groups.has(g))
  )
    reject('snapshot')
  for (const [name] of graph.sources) {
    const previous = data.sources[name],
      current = bindings.sources[name]
    if (!previous || !sameData(previous.source, current.source)) reject('snapshot')
    if (sameData(saved.scope, previous.scope) && !sameData(bindings.scope, current.scope))
      reject('generation')
    rebased(previous.scope, current.scope, true)
  }
  function external(stamp: Stamp) {
    const name = Object.keys(data.sources).find((name) => {
      const previous = data.sources[name]
      return sameData(stamp.scope, previous.scope) && sameData(stamp.source, previous.source)
    })
    if (name === undefined) reject('snapshot')
    return bindings.sources[name].scope
  }
  for (const lane of data.clocks) {
    const nodes = graph.clocks.get(lane.clock)
    if (!nodes || nodes.length !== lane.counters.length || lane.history.length !== graph.ports.length)
      reject('snapshot')
    const q = lane.request
    if (q) {
      if (
        q.maxTurns !== undefined ||
        !sameData(q.scope, saved.scope) ||
        q.clock !== lane.clock ||
        q.through < lane.position ||
        (lane.done && !data.stopped && q.through !== lane.position)
      )
        reject('snapshot')
      q.scope = bindings.scope
      for (const input of q.inputs) input.scope = external(input)
      for (const [name, cut] of Object.entries(q.cuts)) {
        if (!sameData(cut.scope, data.sources[name]?.scope)) reject('snapshot')
        cut.scope = bindings.sources[name].scope
      }
      freeze(q)
    } else if (lane.position !== -1 || !lane.done) reject('snapshot')
    nodes.forEach(({ rate }, i) => checkCounter(lane, i, rate, data.stopped))
    lane.history.forEach((entries, slot) => {
      const port = graph.ports[slot]
      let at = -1,
        revision = -1
      for (const stamp of entries) {
        if (stamp.clock !== port.clock || stamp.at < at || stamp.revision <= revision) reject('snapshot')
        if (port.producer) {
          if (
            !sameData(stamp.scope, saved.scope) ||
            !sameData(stamp.source, [...port.producer.path, port.name]) ||
            stamp.at > lane.position ||
            stamp.clock !== lane.clock
          )
            reject('snapshot')
          stamp.scope = bindings.scope
        } else {
          const binding = data.sources[port.name]
          if (!sameData(binding.scope, stamp.scope) || !sameData(binding.source, stamp.source))
            reject('snapshot')
          stamp.scope = bindings.sources[port.name].scope
        }
        freeze(stamp)
        at = stamp.at
        revision = stamp.revision
      }
    })
  }
  return data
}
