import { gameWorkBudget } from './game-tree.js'
import * as z from 'zod'
import { freeze } from '../declarations.js'
import {
  EngineFault,
  attempt,
  errorCode,
  errorKind,
  issue,
  type ErrorKind,
  type SourcePath as Path,
} from '../result.js'
import { handlerIndex } from './reason.js'
import { failureKind } from './algebra-core.js'
import { instructionsIn, type Action, type Instruction, type Layout } from './plan.js'

const path = z.array(z.union([z.string(), z.int().nonnegative()]))
const route = z.strictObject({
  code: errorCode,
  kind: errorKind,
  path,
  via: z.strictObject({ component: z.string(), path }).optional(),
})
export const failureReportSchema = z.strictObject({
  kind: z.literal('game.failures'),
  version: z.literal(1),
  rules: z.array(
    z.strictObject({
      id: z.string(),
      entity: z.string(),
      path,
      handled: z.array(route.extend({ handler: path })),
      unhandled: z.array(route),
    }),
  ),
})
export type FailureRoute = z.infer<typeof route>
export type FailureReport = z.infer<typeof failureReportSchema>
type Row = FailureReport['rules'][number]
type Site = Pick<FailureRoute, 'code' | 'path'>
type Via = NonNullable<FailureRoute['via']>
type Wave = { pending: number[]; via: Via }
type Deferred = { body: Instruction[]; links: readonly number[]; via: Via }
const key = (path: Path) => path.join('.')

// Group expression faults by the instruction (or trigger/derived column)
// that evaluates them. Paths are compiler-generated field names and indices.
function sites(layout: Layout, charge: (path: Path, cost?: number) => void) {
  const sources = new Map<string, FailureRoute[]>()
  function insert({ code, path }: Site, kind: ErrorKind) {
    charge(path)
    // A failed observation is attached as a cause, not a separate recovery
    // target. Cancellation and invariant failures still escape the detail.
    if (kind !== 'invariant' && kind !== 'cancelled' && path.includes('details')) return
    const edge = path.lastIndexOf('effects')
    const owner = key(path.slice(0, edge < 0 ? 5 : edge + 2))
    const items = sources.get(owner) ?? []
    items.push({ code, kind, path })
    sources.set(owner, items)
  }
  function add(site: Site) {
    const node = layout
      .place(site.path)
      .reduce<unknown>((value, field) => (value as Record<string, unknown>)[field], layout.program) as {
      kind: string
      id: string
    }
    if (node.kind === 'parallel') return // computed from the remaining branch failures
    if (node.kind === 'call') {
      // A code-only contract keeps every kind possible. A promise is
      // enforced by bindCall before any handler can observe the failure.
      const promised = failureKind(layout.registry.resolve(node.id), site.code)
      if (promised) insert(site, promised)
      else for (const kind of errorKind.options) insert(site, kind)
    } else insert(site, node.kind === 'ensure' || node.kind === 'reject' ? 'rejection' : 'failure')
  }
  // Share the source index of all ECS rows. Expand the possible kinds
  // only for source declarations reached by this request.
  const formulas = new Map<string, Site[]>()
  for (const row of layout.graph.rules) formulas.set(key(row.path), row.failures)
  const root = (path: Path) => key(path.slice(0, 4))
  for (const list of layout.derivedFailures.values()) formulas.set(root(list[0].path), list)
  const operations = new Map<string, Map<string, Path>>()
  for (const item of layout.graph.operations) {
    const group = root(item.path)
    const paths = operations.get(group) ?? new Map<string, Path>()
    paths.set(key(item.path), item.path)
    operations.set(group, paths)
  }
  const loaded = new Set<string>()
  return (path: Path) => {
    const group = root(path)
    if (!loaded.has(group)) {
      loaded.add(group)
      formulas.get(group)?.forEach(add)
      for (const position of operations.get(group)?.values() ?? [])
        insert({ code: 'operation.contract', path: position }, 'invariant')
    }
    return sources.get(key(path)) ?? []
  }
}

// Two failures of the same non-fatal kind retain that kind. A mixture
// is a failure. Invariants always bypass aggregation and recovery.
function groupKinds(branches: FailureRoute[][]) {
  const earlier = new Set<ErrorKind>()
  const results = new Set<ErrorKind>()
  for (const branch of branches) {
    const current = new Set(branch.map((x) => x.kind))
    current.delete('invariant')
    for (const kind of current) {
      for (const previous of earlier) results.add(kind === previous ? kind : 'failure')
    }
    for (const kind of current) earlier.add(kind)
  }
  return results
}

/** Explain local recovery boundaries without executing any command. A
 * possible route answers "where does this fault go if it is raised?".
 * It does not assert that an input makes the branch reachable. */
export function failurePaths(layout: Layout, rule?: string) {
  return attempt<FailureReport>(
    () => {
      const all = layout.graph.rules
      const selected = rule === undefined ? all : all.filter((x) => x.id === rule)
      if (rule !== undefined && !selected.length)
        throw new EngineFault(
          issue('analysis.rule', { kind: 'rejection', phase: 'compile', context: { rule } }),
        )
      const local = sites(layout, charge)
      const componentPaths = new Map<number, Path>()
      for (const node of layout.graph.nodes) {
        const slot = layout.slots.get(node.id)
        if (slot !== undefined) componentPaths.set(slot, [...node.path, 'value'])
      }
      const modified = new Set<number>()
      for (const { id } of all) {
        const { instructions, links } = layout.actions.get(id)!
        for (const op of instructionsIn(instructions))
          if (op.kind === 'boost') modified.add(links[op.operand])
      }
      const limit = gameWorkBudget(layout.entities.length)
      let remaining = limit
      function charge(path: Path, cost = 1) {
        remaining -= cost
        if (remaining < 0)
          throw new EngineFault(
            issue('analysis.limit', {
              phase: 'compile',
              path: layout.place(path),
              context: { limit },
            }),
          )
      }
      const rows: Row[] = []
      for (const { id, entity, path } of selected) {
        const action = layout.actions.get(id)!
        const handled: Row['handled'] = []
        // A synchronous reaction is part of the current write's commit wave.
        // Its own continuation runs independently after that wave settles.
        function through(slot: number, write: Path, queue?: Deferred[]) {
          const pending = [slot]
          const visited = new Set<number>()
          const via = { component: layout.names[slot], path: write }
          const reached: FailureRoute[] = []
          const wave = { pending, via }
          for (const current of pending) {
            const deadline = layout.deadlineOf(current)
            if (deadline) reached.push({ code: 'schedule.deadline', kind: 'rejection', path: deadline })
            for (const index of layout.dependents[current]) {
              charge(write)
              if (visited.has(index)) continue
              visited.add(index)
              const reaction = layout.steps[index]
              if (reaction.kind === 'derive') {
                pending.push(reaction.slot)
                const at = componentPaths.get(reaction.slot)!
                for (const reason of local(at)) reached.push(reason)
              } else {
                for (const reason of trigger(reaction.action)) reached.push(reason)
                for (const child of reaction.action.instructions)
                  for (const reason of walk(child, reaction.action.links, wave, queue))
                    reached.push(reason)
              }
            }
          }
          charge(write, reached.length)
          return reached.map((site) => ({ ...site, via }))
        }

        function trigger(action: Action) {
          return local([...action.path, 'trigger'])
        }
        function walk(
          op: Instruction,
          links: readonly number[],
          wave?: Wave,
          queue?: Deferred[],
        ): FailureRoute[] {
          charge(op.path)
          const visit = (child: Instruction) => walk(child, links, wave, queue)
          const own = local(op.path)
          charge(op.path, own.length)
          switch (op.kind) {
            case 'atomic': {
              if (wave) {
                queue?.push({ body: [op], links, via: wave.via })
                return []
              }
              // The transaction has a private ready queue. A triggered
              // rule's later stages bypass handlers inside the transaction,
              // but still have to succeed before the transaction can commit.
              const pending: Deferred[] = []
              const residual = op.body.flatMap((child) => walk(child, links, undefined, pending))
              for (const { body, links, via } of pending) {
                for (const child of body)
                  for (const later of walk(child, links, undefined, pending))
                    residual.push({ via, ...later })
              }
              return residual
            }
            case 'recover': {
              if (wave) {
                queue?.push({ body: [op], links, via: wave.via })
                return []
              }
              const residual: FailureRoute[] = []
              const used = new Set<number>()
              for (const site of op.body.flatMap(visit)) {
                charge(op.path, op.handlers.length)
                const i = handlerIndex(site, op.handlers)
                if (i < 0) residual.push(site)
                else {
                  used.add(i)
                  handled.push({ ...site, handler: [...op.path, 'handlers', i] })
                }
              }
              // An error from a handler escapes this boundary. Sibling
              // handlers are only candidates for the protected body.
              for (const [i, handler] of op.handlers.entries())
                if (used.has(i)) for (const site of handler.body.flatMap(visit)) residual.push(site)
              return residual
            }
            case 'parallel': {
              const branches = op.body.map(visit)
              const paths = branches.flat()
              for (const kind of groupKinds(branches))
                paths.push({ code: 'parallel.failed', kind, path: op.path })
              return paths
            }
            case 'sequence': {
              if (!wave) return op.stages.flatMap((stage) => stage.flatMap(visit))
              const first = op.stages[0].flatMap(visit)
              if (queue)
                for (const body of op.stages.slice(1)) queue.push({ body, links, via: wave.via })
              return first
            }
            case 'withValue':
            case 'guard':
            case 'chance':
              return own.concat(op.body.flatMap(visit))
            case 'wait':
              return []
            case 'ensure':
            case 'fail':
            case 'reject':
            case 'emit':
              return own
            case 'increment':
            case 'set':
            case 'cancel':
            case 'dispel':
            case 'boost': {
              const slot = links[op.operand]
              const result = own.slice()
              if (op.kind === 'increment' || modified.has(slot))
                result.push({ code: 'math.nonFinite', kind: 'failure', path: op.path })
              if (op.kind === 'boost')
                result.push({ code: 'effect.capacity', kind: 'failure', path: op.path })
              if (wave) wave.pending.push(slot)
              else for (const site of through(slot, op.path, queue)) result.push(site)
              return result
            }
          }
        }
        const unhandled = trigger(action).concat(
          action.instructions.flatMap((child) => walk(child, action.links)),
        )
        rows.push({ id, entity, path, handled, unhandled })
      }
      return freeze(layout.place({ kind: 'game.failures', version: 1, rules: rows }))
    },
    'compile',
    'analysis.invalid',
  )
}
