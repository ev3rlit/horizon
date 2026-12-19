import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { checkTree, freeze } from '../declarations.js'
import type { ObservationPort, Observation } from '../composition/observation.js'
import type { DomainPlan } from '../domains/index.js'
import { navigateSchema, type Navigate } from './schema.js'
import { shortestPath } from './path.js'

export type Route = Readonly<{
  cost: number
  waypoints: readonly number[]
  passages: readonly number[]
  commands: readonly string[]
}>

function unwrap<T>(value: Result<T>, path: SourcePath) {
  if (!value.ok) throw new EngineFault({ ...value.error, path: [...path, ...value.error.path] })
  return value.value
}

/** Compile the topology once. Weights and gate predicates read one live
 * port per search. Merely asking for a route issues no commands. */
export function linkNavigation(ir: Navigate, domain: DomainPlan, entity: string, path: SourcePath) {
  const edges = ir.map.passages
  const reads = new Set<string>(),
    commands = new Set<string>()
  const known = new Set(domain.ir.commands.map((c) => c.id))
  if (!domain.game.ir.entities.some((e) => e.id === entity))
    throw new EngineFault(
      issue('behavior.entity', { phase: 'compile', path: ['entity'], context: { entity } }),
    )
  const vertices = new Map<number, number>()
  const outgoing: number[][] = []
  const vertex = (id: number) => {
    if (!vertices.has(id)) vertices.set(id, outgoing.push([]) - 1)
    return vertices.get(id)!
  }
  const from = new Uint32Array(edges.length),
    to = new Uint32Array(edges.length)
  function observe<T extends boolean | number>(r: Result<Observation<T>>, source: SourcePath) {
    const plan = unwrap(r, source)
    for (const key of plan.reads) reads.add(key)
    return (port: ObservationPort, at?: number) => unwrap(plan.evaluate(port, at), source)
  }
  const weights = new Float64Array(edges.length)
  const dynamic: {
    i: number
    allow?: (port: ObservationPort, at?: number) => boolean
    weight?: (port: ObservationPort, at?: number) => number
  }[] = []
  const location = (i: number) => [...path, 'map', 'passages', i]
  function cost(n: number, i: number, phase: 'compile' | 'runtime') {
    if (n < 0)
      throw new EngineFault(
        issue('navigation.cost', { path: [...location(i), 'cost'], phase, context: { cost: n } }),
      )
    return n
  }
  edges.forEach((edge, i) => {
    const source = location(i)
    if (!known.has(edge.command))
      throw new EngineFault(
        issue('behavior.command', {
          phase: 'compile',
          path: [...source, 'command'],
          context: { subject: edge.command },
        }),
      )
    commands.add(edge.command)
    from[i] = vertex(edge.from)
    to[i] = vertex(edge.to)
    outgoing[from[i]].push(i)
    const allow = edge.open && observe(domain.game.predicate(entity, edge.open), [...source, 'open'])
    const weight =
      typeof edge.cost !== 'number'
        ? observe(domain.game.formula(entity, edge.cost), [...source, 'cost'])
        : undefined
    if (typeof edge.cost === 'number') weights[i] = cost(edge.cost, i, 'compile')
    if (allow || weight) dynamic.push({ i, allow, weight })
  })
  function endpoint(key: 'from' | 'to') {
    const input = ir[key],
      source = [...path, key]
    function index(id: number, phase: 'compile' | 'runtime') {
      const slot = vertices.get(id)
      if (slot === undefined)
        throw new EngineFault(issue('navigation.waypoint', { phase, path: source, context: { id } }))
      return { slot, id }
    }
    if (typeof input === 'number') {
      const fixed = index(input, 'compile')
      return () => fixed
    }
    const read = observe(domain.game.formula(entity, input), source)
    return (port: ObservationPort, at?: number) => index(read(port, at), 'runtime')
  }
  const start = endpoint('from'),
    goal = endpoint('to')
  const graph = { from, to, outgoing }
  return freeze({
    ir,
    reads: [...reads],
    commands: [...commands],
    find(port: ObservationPort, at?: number): Result<Route> {
      return attempt(
        () => {
          const a = start(port, at),
            b = goal(port, at)
          if (a.slot === b.slot)
            return freeze({ cost: 0, waypoints: [a.id], passages: [], commands: [] })
          const live = dynamic.length ? weights.slice() : weights
          // Check all open dynamic weights before Dijkstra can settle the goal.
          for (const { i, allow, weight } of dynamic) {
            if (allow && !allow(port, at)) live[i] = Infinity
            else if (weight) live[i] = cost(weight(port, at), i, 'runtime')
          }
          const route = shortestPath(graph, live, a.slot, b.slot)
          if (!route)
            throw new EngineFault(
              issue('navigation.unreachable', {
                kind: 'rejection',
                path,
                context: { from: a.id, to: b.id, committed: false },
              }),
            )
          if (route.overflow !== undefined)
            throw new EngineFault(
              issue('math.nonFinite', { path: [...location(route.overflow), 'cost'] }),
            )
          return freeze({
            ...route,
            waypoints: [a.id, ...route.passages.map((i) => edges[i].to)],
            commands: route.passages.map((i) => edges[i].command),
          })
        },
        'runtime',
        'navigation.failed',
      )
    },
  })
}
export function compileNavigation(source: unknown, domain: DomainPlan, entity: string) {
  checkTree(source)
  return linkNavigation(freeze(navigateSchema.parse(source)), domain, entity, [])
}
export const compileNavigationResult = (source: unknown, domain: DomainPlan, entity: string) =>
  attempt(() => compileNavigation(source, domain, entity), 'compile', 'navigation.invalid')
