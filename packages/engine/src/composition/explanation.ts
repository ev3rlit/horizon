import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { attempt, EngineFault, issue, type SourcePath } from '../result.js'
import { broadcastPlanSchema, broadcastPlans } from './broadcast.js'
import { standardAlgebra } from './algebra.js'
import { draws, instructionsIn, type GameGraph, type Instruction, type Layout } from './plan.js'

const path = z.array(z.union([z.string(), z.int().nonnegative()]))
const count = z.int().nonnegative()
const strings = z.array(z.string())
export const explanationOptionsSchema = z.strictObject({
  topic: z.enum(['plan', 'dependencies', 'effects', 'optimization']).default('plan'),
  unit: z.string().min(1).optional(),
  offset: count.default(0),
  limit: z.int().min(1).max(200).default(50),
})
export type ExplanationOptions = z.input<typeof explanationOptionsSchema>
const instruction = z.strictObject({
  kind: z.string(),
  path,
  boundary: z.enum([
    'atomic',
    'sequence',
    'join',
    'suspend',
    'candidate',
    'publish',
    'evaluate',
    'recover',
  ]),
  target: z.string().optional(),
  event: z.string().optional(),
  ticks: count.optional(),
  staged: z.boolean().optional(),
})
const unit = z.strictObject({
  id: z.string(),
  kind: z.enum(['rule', 'derive', 'state', 'clock']),
  path,
  reads: strings,
  writes: strings,
  relations: strings,
  slot: count.optional(),
  trigger: z.string().optional(),
  watches: strings.optional(),
  instructions: z.array(instruction).optional(),
  failures: z.array(z.strictObject({ code: z.string(), path })).optional(),
  handlers: z.array(z.strictObject({ code: z.string(), kind: z.string().optional(), path })).optional(),
  emits: strings.optional(),
  determinism: z.enum(['deterministic', 'seeded', 'host-dependent']),
  unknownAccess: z.boolean(),
})
type Unit = z.infer<typeof unit>
const incidence = z.strictObject({ count, examples: strings })
const resource = z.strictObject({
  id: z.string(),
  readers: incidence,
  writers: incidence,
  conflicts: z.array(z.enum(['read-write', 'write-write'])),
})
const decision = z.strictObject({
  name: z.string(),
  status: z.enum(['applied', 'deferred']),
  reason: z.string(),
  count,
})
export const planExplanationSchema = z.strictObject({
  kind: z.literal('game.explanation'),
  version: z.literal(1),
  topic: explanationOptionsSchema.shape.topic.unwrap(),
  summary: z.strictObject({
    backend: z.literal('javascript'),
    scheduler: z.literal('serial'),
    layout: z.literal('columns'),
    slots: count,
    archetypes: count,
    rules: count,
    nodes: count,
    operations: count,
    hostOperations: strings,
    unknownAccess: z.boolean(),
  }),
  page: z.strictObject({ offset: count, limit: count, total: count }),
  units: z.array(unit),
  resources: z.array(resource).optional(),
  optimizations: z.array(decision).optional(),
  broadcasts: z.array(broadcastPlanSchema).optional(),
})
export type PlanExplanation = z.infer<typeof planExplanationSchema>

function describe(
  op: Instruction,
  links: readonly number[],
  names: string[],
): z.infer<typeof instruction> {
  const { kind, path } = op
  switch (op.kind) {
    case 'atomic':
      return { kind, path, boundary: 'atomic' }
    case 'sequence':
      return { kind, path, boundary: 'sequence' }
    case 'parallel':
      return { kind, path, boundary: 'join', staged: op.staged }
    case 'recover':
      return { kind, path, boundary: 'recover' }
    case 'wait':
      return { kind, path, boundary: 'suspend', ticks: op.duration }
    case 'emit':
      return { kind, path, boundary: 'publish', event: op.name }
    case 'set':
    case 'increment':
    case 'cancel':
    case 'dispel':
    case 'boost':
      return { kind, path, boundary: 'candidate', target: names[links[op.operand]] }
    default:
      return { kind, path, boundary: 'evaluate' }
  }
}

// Count incidences instead of computing a quadratic cross product of all
// writers and readers. Rules on different triggers may never run together.
// A potential conflict is not a claim about the dispatch order of events.
function resources(layout: Layout, rows: Unit[]) {
  const graph = layout.graph
  const entries = new Map<string, z.infer<typeof resource>>()
  for (const row of rows)
    for (const id of [...row.reads, ...row.writes]) {
      if (!entries.has(id))
        entries.set(id, {
          id,
          readers: { count: 0, examples: [] },
          writers: { count: 0, examples: [] },
          conflicts: [],
        })
    }
  function add(key: string, side: 'readers' | 'writers', id: string) {
    const item = entries.get(key)?.[side]
    if (!item) return
    item.count++
    if (item.examples.length < 8) item.examples.push(id)
  }
  for (const rule of graph.rules) {
    for (const key of rule.reads) add(key, 'readers', rule.id)
    for (const key of rule.writes) add(key, 'writers', rule.id)
  }
  for (const node of graph.nodes) {
    if (layout.actions.has(node.id)) continue
    for (const key of node.inputs) if (!layout.actions.has(key)) add(key, 'readers', node.id)
  }
  for (const step of layout.steps)
    if (step.kind === 'derive') {
      const id = layout.names[step.slot]
      add(id, 'writers', id)
    }
  for (const item of entries.values()) {
    const { readers, writers } = item
    if (writers.count > 1) item.conflicts.push('write-write')
    if (
      writers.count &&
      readers.count &&
      (writers.count > 1 || readers.count > 1 || writers.examples[0] !== readers.examples[0])
    )
      item.conflicts.push('read-write')
  }
  return [...entries.values()]
}

function decisions(layout: Layout, host: boolean): z.infer<typeof decision>[] {
  const { folded } = layout.graph
  const n = folded.expressions + folded.predicates
  const dirty = layout.steps.length
  return [
    {
      name: 'constant-folding',
      status: n ? 'applied' : 'deferred',
      count: n,
      reason: n
        ? 'finite-constant-operands'
        : layout.settings.foldConstants
          ? 'no-eligible-expression'
          : 'disabled',
    },
    ...(
      [
        [
          'predicate-pruning',
          layout.optimized.pruned,
          layout.settings.prunePredicates,
          'neutral-or-unreachable',
        ],
        [
          'operand-reuse',
          layout.optimized.reused,
          layout.settings.reuseOperands,
          'identical-pure-siblings',
        ],
        [
          'arithmetic-fusion',
          layout.optimized.fused,
          layout.settings.fuseArithmetic,
          'checked-multiply-add',
        ],
      ] as const
    ).map(([name, count, enabled, reason]) => ({
      name,
      count,
      status: count ? ('applied' as const) : ('deferred' as const),
      reason: count ? reason : enabled ? 'no-eligible-expression' : 'disabled',
    })),
    {
      name: 'dirty-tracking',
      status: dirty ? 'applied' : 'deferred',
      count: dirty,
      reason: dirty ? 'linked-dependents' : 'no-dependent-node',
    },
    {
      name: 'parallel-dispatch',
      status: 'deferred',
      count: 0,
      reason: host ? 'unknown-host-access' : 'ordered-simulation-commits',
    },
  ]
}

type Site = { id: string; path: SourcePath }
function analyze(
  layout: Layout,
  { topic, unit, limit, offset }: z.output<typeof explanationOptionsSchema>,
): PlanExplanation {
  const graph = layout.graph
  // A host implementation is outside the proof supplied by this compiler.
  // Treat the whole linked program conservatively, including indirect reads.
  const hostOperations = [
    ...new Set(graph.operations.filter((op) => !standardAlgebra.resolve(op.id)).map((op) => op.id)),
  ]
  const unknownAccess = !!hostOperations.length
  const details = topic === 'plan' || topic === 'effects'
  const rows: Unit[] = []
  // Reactive rules also occupy a topological node. Their trigger reads
  // and writes are already in graph.rules and must only be counted once.
  const nodes = graph.nodes.filter((node) => !layout.actions.has(node.id))
  const total = graph.rules.length + nodes.length
  function base({ id, path }: Site, reads: string[], writes: string[], seeded = false): Unit {
    return {
      id,
      path,
      kind: 'rule',
      reads,
      writes,
      relations: [],
      unknownAccess,
      determinism: unknownAccess ? 'host-dependent' : seeded ? 'seeded' : 'deterministic',
    }
  }
  function rule(row: GameGraph['rules'][number]) {
    const action = layout.actions.get(row.id)!
    const steps = [...instructionsIn(action.instructions)]
    rows.push({
      ...base(row, row.reads, row.writes, steps.some(draws)),
      trigger: row.trigger.kind,
      relations: row.relationReads ?? [],
      ...(row.watches && { watches: row.watches }),
      ...(details && {
        instructions: steps.map((op) => describe(op, action.links, layout.names)),
        failures: row.failures,
        handlers: row.handlers,
        emits: row.emits,
      }),
    })
  }
  function node(row: GameGraph['nodes'][number]) {
    const slot = layout.slots.get(row.id)
    const computed = slot !== undefined && derived.has(slot)
    const kind = slot === undefined ? 'clock' : computed ? 'derive' : 'state'
    rows.push({
      ...base(row, computed ? row.inputs : [], computed ? [row.id] : []),
      kind,
      ...(slot !== undefined && { slot }),
      ...(details && slot !== undefined && { failures: layout.derivedFailures.get(slot) ?? [] }),
    })
  }
  let start = offset
  if (unit !== undefined) {
    if (offset) throw new EngineFault(issue('analysis.page', { phase: 'validation', path: ['offset'] }))
    start = graph.rules.findIndex((item) => item.id === unit)
    if (start < 0) {
      const index = nodes.findIndex((item) => item.id === unit)
      if (index < 0)
        throw new EngineFault(
          issue('analysis.unit', { phase: 'validation', path: ['unit'], context: { unit } }),
        )
      start = graph.rules.length + index
    }
  }
  const end = Math.min(total, start + (unit ? 1 : limit))
  const derived = new Set<number>()
  if (end > graph.rules.length)
    for (const step of layout.steps) if (step.kind === 'derive') derived.add(step.slot)
  for (let i = start; i < end; i++) {
    if (i < graph.rules.length) rule(graph.rules[i])
    else node(nodes[i - graph.rules.length])
  }
  return freeze<PlanExplanation>({
    kind: 'game.explanation',
    version: 1,
    topic,
    summary: {
      backend: 'javascript',
      scheduler: 'serial',
      layout: 'columns',
      slots: layout.canonical.length,
      archetypes: graph.archetypes.length,
      rules: graph.rules.length,
      nodes: nodes.length,
      operations: graph.operations.length,
      hostOperations,
      unknownAccess,
    },
    page: { offset: start, limit: unit ? 1 : limit, total },
    units: rows,
    ...((topic === 'dependencies' || topic === 'plan') && { resources: resources(layout, rows) }),
    ...((topic === 'optimization' || topic === 'plan') && {
      optimizations: decisions(layout, unknownAccess),
      broadcasts: broadcastPlans(layout, limit),
    }),
  })
}

export function explainPlan(layout: Layout, options: ExplanationOptions = {}) {
  return attempt(
    () => {
      checkTree(options)
      return freeze(layout.place(analyze(layout, explanationOptionsSchema.parse(options))))
    },
    'compile',
    'analysis.invalid',
  )
}
