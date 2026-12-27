import { advanceFrequency, occurrences } from '../chrono/frequency.js'
import { sameData } from '../declarations.js'
import type { Lane } from './lane.js'
import type { Graph, Port } from './link.js'
import type { Bindings, ExecutionSession, Stamp } from './types.js'

// Internal read-only projections of a linked lane. The host never receives
// writable counters, and in particular cannot infer a pause from a null due.
export const observations = new WeakMap<ExecutionSession, (name: string) => ClockObservation>()
export type ClockObservation = ReturnType<typeof observe>

export function observe(graph: Graph, lane: Lane, bindings: Bindings, paused: Set<string>) {
  const { nodes, state } = lane
  const external = [...graph.sources.values()].filter((p) => p.clock === state.clock)
  const matches = (s: Stamp, p: Port) => {
    const bound = bindings.sources[p.name]
    return sameData(bound.scope, s.scope) && sameData(bound.source, s.source)
  }
  const triggers = nodes.flatMap((n) => (n.cause && !n.cause.producer ? [n.cause] : []))
  return {
    initial: bindings.initial,
    sources: bindings.sources,
    get pauses() {
      return [...paused]
    },
    get paused() {
      return nodes[0].parents.some((p) => paused.has(p))
    },
    get request() {
      return state.request
    },
    get position() {
      return state.position
    },
    get done() {
      return state.done
    },
    accepts(s: Stamp) {
      return external.some((p) => matches(s, p))
    },
    // A trigger has fired by the committed instant. Window readers may still
    // need the same event on a slower grid, so keep the slowest watermark.
    consumed(s: Stamp) {
      return (
        s.at <= state.position &&
        external.every(
          (p) => !matches(s, p) || !lane.windows.get(p.slot)?.some((i) => state.counters[i].last < s.at),
        )
      )
    },
    nextOpen(open: readonly Stamp[]) {
      return open.find((s) => triggers.some((p) => matches(s, p)))?.at
    },
    remaining(elapsed: number, open: readonly Stamp[]) {
      const times = new Set<number>()
      for (const p of triggers) {
        for (const s of state.history[p.slot])
          if (s.at > state.position && s.at <= elapsed) times.add(s.at)
        for (const s of open) if (s.at <= elapsed && matches(s, p)) times.add(s.at)
      }
      const grids = nodes.flatMap((n, i) =>
        n.rate ? [{ rate: n.rate, cursor: { ...state.counters[i] } }] : [],
      )
      const master = grids.find((a) =>
        grids.every(
          (b) =>
            (BigInt(a.rate.count) * BigInt(b.rate.window)) %
              (BigInt(a.rate.window) * BigInt(b.rate.count)) ===
            0n,
        ),
      )
      if (master) {
        const { rate, cursor } = master
        let count = occurrences(rate, elapsed) - cursor.run
        for (const at of times) if (occurrences(rate, at) === occurrences(rate, at - 1)) count++
        return count
      }
      for (const { rate, cursor } of grids) {
        // Bound the cost of a diagnostic for unrelated grids after a long gap.
        if (occurrences(rate, elapsed) - cursor.run > 100000) return null
        while (cursor.due <= elapsed) {
          times.add(cursor.due)
          advanceFrequency(cursor, rate)
        }
      }
      return times.size
    },
  }
}
