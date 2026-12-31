import * as z from 'zod'
import type { OptimizationCounts } from './optimization.js'
import { freeze } from '../declarations.js'
import type { OperationSite } from './algebra-core.js'
import { isStandard } from './algebra-ids.js'
import { instructionsIn, type Action, type GameGraph } from './plan.js'
import type { Game, Rule } from './schema.js'

const reason = z.enum([
  'new',
  'contract',
  'registry',
  'options',
  'moved',
  'edited',
  'dynamic',
  'host',
  'budget',
])
type Reason = z.infer<typeof reason>
export const compilationReportSchema = z.strictObject({
  kind: z.literal('game.compilation'),
  version: z.literal(1),
  reused: z.array(z.string()),
  compiled: z.array(z.strictObject({ id: z.string(), reason })),
  removed: z.array(z.string()),
  counts: z.strictObject({
    reused: z.int().nonnegative(),
    compiled: z.int().nonnegative(),
    removed: z.int().nonnegative(),
  }),
})
export type CompilationReport = z.infer<typeof compilationReportSchema>

type Entry = OptimizationCounts & {
  rule: Rule
  action: Action
  info: GameGraph['rules'][number]
  cost: number
  operations: OperationSite[]
  expressions: number
  predicates: number
  foreign?: ReadonlySet<string>
  counted?: ReadonlySet<string>
}
export type RuleIndex = Map<string, Entry | Reason>

// The schema has detached and normalized both inputs. Struct field order
// determines slots, and a primitive owns the meaning of its option order.
// Use ordered comparison, without treating a hash match as equality.
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  const other = Object.keys(b)
  return (
    keys.length === other.length &&
    keys.every((key, i) => key === other[i] && same(Reflect.get(a, key), Reflect.get(b, key)))
  )
}
function sameShape(a: Game, b: Game) {
  const { entities: left, systems: ls, ...before } = a
  const { entities: right, systems: rs, ...after } = b
  if (left.length !== right.length || ls.length !== rs.length || !same(before, after)) return false
  return (
    left.every(({ rules, ...entity }, i) => {
      const { rules: other, ...next } = right[i]
      return same(entity, next)
    }) &&
    ls.every(({ rules, ...system }, i) => {
      const { rules: other, ...next } = rs[i]
      return same(system, next)
    })
  )
}

function eligible(entry: Entry): Entry | Reason {
  const { action, rule, operations } = entry
  const kind = rule.trigger.kind
  if (kind !== 'event' && kind !== 'every' && kind !== 'at' && kind !== 'frequency') return 'dynamic'
  if (operations.some((op) => !isStandard(op.id))) return 'host'
  // Save sets and policy conflicts are resolved across the entire graph.
  // Always rebuild them against the new version.
  for (const op of instructionsIn(action.instructions))
    if (op.kind === 'atomic' || (op.kind === 'boost' && op.policy)) return 'dynamic'
  return entry
}

export function ruleIndex(
  ir: Game,
  previous?: { ir: Game; index: RuleIndex },
  invalidate?: 'registry' | 'options',
) {
  const index: RuleIndex = new Map()
  const reused: string[] = []
  const compiled: CompilationReport['compiled'] = []
  const invalid = invalidate ?? (previous && !sameShape(previous.ir, ir) ? 'contract' : undefined)
  return {
    get(id: string, path: Action['path'], rule: Rule, budget: number) {
      const old = previous?.index.get(id)
      const reason: Reason | undefined = !old
        ? 'new'
        : (invalid ??
          (typeof old === 'string'
            ? old
            : !same(path, old.action.path)
              ? 'moved'
              : !same(rule, old.rule)
                ? 'edited'
                : old.cost > budget
                  ? 'budget'
                  : undefined))
      if (reason || !old || typeof old === 'string') {
        compiled.push({ id, reason: reason ?? 'new' })
        return
      }
      index.set(id, old)
      reused.push(id)
      return old
    },
    put(entry: Entry) {
      index.set(entry.action.id, eligible(entry))
    },
    finish() {
      const removed = previous ? [...previous.index.keys()].filter((id) => !index.has(id)) : []
      const report = freeze<CompilationReport>({
        kind: 'game.compilation',
        version: 1,
        reused,
        compiled,
        removed,
        counts: { reused: reused.length, compiled: compiled.length, removed: removed.length },
      })
      previous = undefined
      return { index, report }
    },
  }
}
export type RuleCache = ReturnType<typeof ruleIndex>
