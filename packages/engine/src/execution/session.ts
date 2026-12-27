import { checkTree, freeze, sameData } from '../declarations.js'
import { attempt, EngineFault, type Result } from '../result.js'
import { registerWrite, type Graph, type Node } from './link.js'
import { accept, createLane, discard, freshClock, nextDeadline, progress, type Lane } from './lane.js'
import {
  get,
  initialSchema,
  invalid,
  reject,
  requestSchema,
  scopeSchema,
  sourcesSchema,
} from './schema.js'
import { restore, save } from './snapshot.js'
import { observations, observe } from './observation.js'
import type { Bindings, ExecutionSession, ExecutionSnapshot, Report } from './types.js'

function authorize(graph: Graph, b: Bindings) {
  checkTree(b.scope)
  checkTree(b.sources)
  checkTree(b.initial)
  const bindings: Bindings = {
    scope: freeze(scopeSchema.parse(b.scope)),
    sources: freeze(sourcesSchema.parse(b.sources)),
    initial: freeze(initialSchema.parse(b.initial)),
    prepare: b.prepare.bind(b),
    commit: b.commit.bind(b),
    discard: b.discard.bind(b),
    authorize: b.authorize.bind(b),
  }
  for (const name of graph.sources.keys()) {
    if (!get(bindings.sources, name)) invalid('execution.source', ['sources', name])
  }
  const writes = new Map<string, Node>()
  for (const nodes of graph.clocks.values())
    for (const node of nodes) {
      for (const { read, port, name } of node.reads)
        if (read.initial) {
          const initial = get(bindings.initial, read.initial)
          if (!initial || initial.clock !== port.clock || initial.at !== 0)
            invalid('execution.initial', [...node.origin, 'reads', name, 'initial'])
        }
      const result = bindings.authorize(node.path, node.work)
      if (!result.ok) throw new EngineFault(result.error)
      for (const name of node.work.writes) {
        const target = get(result.value, name)
        if (typeof target !== 'string' || !target) invalid('execution.write', node.origin, { name })
        registerWrite(writes, target, node)
      }
    }
  return bindings
}

export function openSession(
  graph: Graph,
  host: Bindings,
  snapshot?: ExecutionSnapshot,
): Result<ExecutionSession> {
  return attempt(
    () => {
      const bindings = authorize(graph, host)
      const saved = snapshot === undefined ? undefined : restore(graph, bindings, snapshot)
      const lanes = new Map<string, Lane>()
      const paused = new Set(saved?.paused)
      let busy = false,
        closed = false,
        stopped = saved?.stopped ?? false
      for (const [clock, nodes] of graph.clocks) {
        const state = saved?.clocks.find((c) => c.clock === clock) ?? freshClock(graph, clock)
        lanes.set(clock, createLane(nodes, state))
      }
      function checkPause(group: string) {
        for (const lane of lanes.values()) {
          if (!lane.nodes.some((n) => n.parents.includes(group))) continue
          if (lane.nodes.some((n) => !n.parents.includes(group))) reject('pause')
          if (lane.active) reject('pending')
        }
      }
      for (const group of paused) checkPause(group)

      const isClosed = () => closed
      function cancel() {
        for (const lane of lanes.values()) {
          try {
            discard(lane, bindings)
          } catch {
            /* Dispose all remaining owners, even after failure. */
          }
        }
      }
      function release() {
        cancel()
        lanes.clear()
      }
      function guarded<T>(fn: () => T): Result<T> {
        return attempt(
          () => {
            if (closed) reject('closed')
            if (busy) reject('busy')
            busy = true
            try {
              return fn()
            } finally {
              busy = false
              if (closed) release()
            }
          },
          'runtime',
          'execution.runtime',
        )
      }
      function finish(report: Report) {
        if (report.stopped) {
          stopped = true
          cancel()
        }
        return report
      }

      const session: ExecutionSession = {
        nextDue(clock) {
          return guarded(() => {
            const lane = lanes.get(clock)
            if (!lane) reject('clock')
            if (stopped || lane.nodes[0].parents.some((name) => paused.has(name))) return null
            if (lane.blocked) reject('failed')
            return nextDeadline(lane)?.at ?? null
          })
        },
        advance(input) {
          return guarded(() => {
            checkTree(input)
            const { maxTurns = Infinity, ...request } = requestSchema.parse(input)
            if (!sameData(request.scope, bindings.scope)) reject('generation')
            const lane = lanes.get(request.clock)
            if (!lane) reject('clock')
            if (stopped) return freeze({ notices: [], waiting: [], pending: [], stopped })
            const node = lane.nodes[0]
            if (node.parents.some((name) => paused.has(name)))
              return freeze({
                notices: [],
                pending: [],
                waiting: [{ reason: 'paused' as const, path: node.path, at: request.through }],
                stopped,
              })
            if (lane.blocked) reject('failed')
            accept(lane, graph, bindings, freeze(request))
            return finish(progress(lane, bindings, maxTurns, isClosed))
          })
        },
        complete(message) {
          return guarded(() => {
            checkTree(message)
            const lane = lanes.get(message.ticket.clock)
            if (stopped || !lane?.active?.pending || !sameData(lane.active.pending, message.ticket))
              reject('staleCompletion')
            return finish(progress(lane, bindings, lane.active.budget, isClosed, message.result))
          })
        },
        setPaused(path, enabled) {
          return guarded(() => {
            const group = path.join('.')
            if (!graph.groups.has(group) || !sameData(group.split('.'), path)) reject('reference')
            checkPause(group)
            if (enabled) paused.add(group)
            else paused.delete(group)
          })
        },
        snapshot() {
          return guarded(() => save(graph, bindings, lanes, paused, stopped))
        },
        dispose() {
          if (closed) return
          closed = true
          if (!busy) release()
        },
      }
      observations.set(session, (clock) => {
        const lane = lanes.get(clock)
        if (!lane) reject('clock')
        return observe(graph, lane, bindings, paused)
      })
      return Object.freeze(session)
    },
    'runtime',
    'execution.open',
  )
}
