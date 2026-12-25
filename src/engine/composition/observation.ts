import { freeze, checkTree } from '../declarations.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { calculation, clock, checked, type FoldCounts } from './calculation.js'
import { functionsOf } from './function-link.js'
import { keyOf, ticks, type GameGraph, type Layout } from './plan.js'
import {
  expressionSchema,
  conditionSchema,
  type Ref,
  type Expression,
  type Condition,
} from './schema.js'
import type { OperationSite } from './algebra.js'

export interface ObservationPort {
  read(ref: Ref): number
  readonly time?: number
  readonly tick?: number
  readonly graph?: GameGraph
  /** Identity of the linked structure. Comparing it never expands a graph. */
  readonly structure?: object
  related?(entity: string, relation: string): string | undefined
}
type Context = { port: ObservationPort; tick: number; payload: number }
export type Observation<T extends boolean | number> = Readonly<{
  ir: T extends boolean ? Condition : Expression
  reads: readonly string[]
  operations: readonly OperationSite[]
  folded: Readonly<FoldCounts>
  failures: readonly { code: string; path: SourcePath }[]
  evaluate(port: ObservationPort, at?: number): Result<T>
}>
function observationTick(port: ObservationPort, at?: number) {
  let tick = at === undefined ? port.tick : undefined
  if (tick === undefined) {
    const time = at === undefined ? port.time : at
    if (typeof time === 'number' && time >= 0) tick = ticks(time)
  }
  if (tick === undefined || !Number.isSafeInteger(tick) || tick < 0)
    throw new EngineFault(issue('observation.clock', { context: { source: clock } }))
  return tick === 0 ? 0 : tick
}
function missing(path: SourcePath, subject: string): never {
  throw new EngineFault(issue('observation.reference', { phase: 'compile', path, context: { subject } }))
}
export function observations(layout: Layout) {
  const current = (port: ObservationPort) =>
    port.structure ? port.structure === layout.token : port.graph === layout.description
  function linked(port: ObservationPort, entity: string, relation: string, to: string) {
    if (port.structure && port.related) return port.related(entity, relation) === to
    return (
      !port.graph ||
      port.graph.relations.some((r) => r.from === entity && r.relation === relation && r.to === to)
    )
  }
  const functions = functionsOf(layout.ir)
  function scope(entity: string) {
    if (!layout.ir.entities.some((row) => row.id === entity)) missing(['entity'], entity)
    const reads = new Set<string>(),
      operations: OperationSite[] = [],
      failures: { code: string; path: SourcePath }[] = []
    const folded = { expressions: 0, predicates: 0 }
    const compiler = calculation<Context>({
      folded,
      source: [],
      input: false,
      reads,
      operations,
      failures,
      registry: layout.registry,
      count(node, path) {
        const value = layout.relationships.aggregate(node, entity, path)
        return ({ port }) => {
          if (!current(port))
            throw new EngineFault(issue('observation.stale', { kind: 'rejection', path }))
          return value
        }
      },
      read(node, path) {
        const relation = node.kind === 'related' ? node.relation : undefined
        const owner =
          node.kind === 'related'
            ? layout.links.get(entity + '.' + node.relation)
            : (node.entity ?? entity)
        if (!owner) missing(path, entity + '.' + relation)
        const ref: Ref = Object.freeze({
          kind: 'ref',
          entity: owner,
          component: node.component,
          ...(node.path && { path: node.path }),
        })
        const name = keyOf(ref)
        if (!layout.slots.has(name)) missing(path, name)
        reads.add(name)
        return ({ port }) => {
          if (relation && !current(port) && !linked(port, entity, relation, owner))
            throw new EngineFault(
              issue('observation.stale', { kind: 'rejection', path, context: { entity, relation } }),
            )
          return checked(port.read(ref), path)
        }
      },
    })
    function observation<T extends number | boolean>(
      ir: Observation<T>['ir'],
      compute: (ctx: Context) => T,
    ): Observation<T> {
      return freeze({
        ir,
        reads: [...reads],
        folded,
        operations,
        failures,
        evaluate(port: ObservationPort, at?: number) {
          let sample: number | undefined
          return attempt(
            () =>
              compute({
                port,
                payload: 0,
                get tick() {
                  return (sample ??= observationTick(port, at))
                },
              }),
            'runtime',
            'observation.read',
          )
        },
      })
    }
    return { compiler, observation }
  }
  return {
    predicate(entity: string, source: unknown): Result<Observation<boolean>> {
      return attempt(
        () => {
          checkTree(source)
          const ir = conditionSchema.parse(source)
          const { compiler, observation } = scope(entity)
          const program = functions?.formula(ir, 'condition', []) ?? ir
          return observation<boolean>(ir, compiler.condition(program, []))
        },
        'compile',
        'observation.invalid',
      )
    },
    formula(entity: string, source: unknown): Result<Observation<number>> {
      return attempt(
        () => {
          checkTree(source)
          const ir = expressionSchema.parse(source)
          const { compiler, observation } = scope(entity)
          const program = functions?.formula(ir, 'expression', []) ?? ir
          return observation<number>(ir, compiler.expression(program, []))
        },
        'compile',
        'observation.invalid',
      )
    },
  }
}
