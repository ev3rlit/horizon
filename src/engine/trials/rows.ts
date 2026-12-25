import { samplingCursor, type ReplayPlan } from '../composition/recording.js'
import { keyOf, ticks, type GameGraph } from '../composition/plan.js'
import { type Expression, type Rule } from '../composition/schema.js'
import { freeze } from '../declarations.js'
import { captureNodes } from './capture.js'
import type { Trials, TrialTrace } from './schema.js'

// A row partition replays the *same* broadcast stream over disjoint entity
// ranges. No event, decision, exception or host callback may need merging.
// This is stricter than independence alone: a serial trap could stop an input
// before a later row, and skipping that boundary would change the result.
export type RowPartition = {
  parts: Trials[]
  ranges: { start: number; end: number }[]
  ticks: number[]
  cursors: number[]
}

// Exponents give a conservative upper bound on intermediate MSB positions.
// If |x| <= 2^a and |y| <= 2^b then |x+y| <= 2^(max(a,b)+1).
// Leave one bit of slack when bounding a literal near a power of two.
const exponent = (n: number) => Math.max(0, Math.ceil(Math.log2(Math.abs(n))) + 1)
function limit(value: Expression, payload: number, fields?: ReadonlySet<string>): number {
  if (typeof value === 'number') return exponent(value)
  if (value.kind === 'payload' && !value.field && !fields) return payload
  if (value.kind === 'ref' && fields?.has(value.component) && !value.path) return payload
  if (!('left' in value)) return Infinity
  const a = limit(value.left, payload, fields),
    b = limit(value.right, payload, fields)
  switch (value.kind) {
    case 'min':
    case 'max':
      return Math.max(a, b)
    case 'add':
      return Math.max(a, b) + 1
    case 'multiply':
      return a + b
    case 'divide':
      return typeof value.right === 'number' && Math.abs(value.right) >= 1 ? a : Infinity
  }
}

function independent(ir: Trials, graph: GameGraph) {
  const { game } = ir
  if (
    game.types ||
    game.functions ||
    game.templates ||
    game.catalog ||
    game.queries?.length ||
    game.relationTypes?.length ||
    graph.relations.length ||
    graph.operations.length ||
    graph.archetypes.length !== 1
  )
    return false
  // Check linked keys, including implicit reads made by increment. Local
  // source syntax alone would miss explicit targets or an expanded system.
  for (const rule of graph.rules) {
    const own = (key: string) => key.startsWith(rule.entity + '.')
    if (
      rule.trigger.kind !== 'event' ||
      rule.emits.length ||
      rule.handlers.length ||
      rule.failures.some((f) => f.code !== 'math.nonFinite') ||
      !rule.writes.every(own) ||
      !rule.reads.every(own)
    )
      return false
  }
  for (const node of graph.nodes) {
    const prefix = node.id.slice(0, node.id.indexOf('.') + 1)
    if (!node.inputs.every((key) => key.startsWith(prefix))) return false
  }
  const { inputs } = ir.runs[0].recording
  let input = 0,
    largest = 0,
    writes = 0
  for (const item of inputs) {
    if (item.entity || typeof item.value === 'object') return false
    input = Math.max(input, exponent(item.value ?? 1))
  }
  const simple = (rule: Rule) => {
    if (rule.trigger.kind !== 'event' || rule.trigger.fields || rule.trigger.target) return false
    for (const op of rule.effects) {
      if (op.kind !== 'set' && op.kind !== 'increment') return false
      if (op.target.kind !== 'ref' || op.target.path) return false
      largest = Math.max(largest, limit(op.value, input))
      writes++
    }
    return true
  }
  for (const system of game.systems) if (!system.rules.every(simple)) return false
  for (const row of game.entities) {
    if (
      row.bases ||
      row.templates ||
      row.values ||
      row.omit ||
      row.relations?.length ||
      !row.rules.every(simple)
    )
      return false
    for (const c of row.components) {
      if (c.kind === 'data') return false
      if (c.kind === 'component') {
        largest = Math.max(largest, exponent(c.initial))
        if (c.bounds) largest = Math.max(largest, exponent(c.bounds.min), exponent(c.bounds.max))
      }
    }
  }
  // Each unguarded instruction executes at most once per row and input.
  // There are no feedback triggers, waits or time-dependent expressions.
  const stored = largest + exponent(1 + writes * inputs.length)
  if (stored > 1023) return false
  const fields = new Set<string>()
  for (const row of game.entities) {
    fields.clear()
    for (const c of row.components) if (c.kind === 'component') fields.add(c.id)
    for (const c of row.components)
      if (c.kind === 'derive' && limit(c.value, stored, fields) > 1023) return false
  }
  return true
}

// Prove the original trace fits as one capture. Otherwise smaller partitions
// might individually fit when a serial run would return trial.captureLimit.
function timeline(ir: Trials, plan: ReplayPlan) {
  const count = ir.signals.length
  const remaining = captureNodes - 16 - count
  const times: number[] = [],
    cursors: number[] = []
  const { inputs } = plan.ir
  const { endTick } = plan.schedule
  const next = samplingCursor(plan.schedule)
  let sample = next(),
    cursor = 0
  for (;;) {
    const at = Math.min(sample, endTick, cursor < inputs.length ? ticks(inputs[cursor].at) : Infinity)
    if ((times.length + 1) * (count + 2) > remaining) return
    while (cursor < inputs.length && ticks(inputs[cursor].at) <= at) cursor++
    if (sample === at) sample = next()
    times.push(at)
    cursors.push(cursor)
    if (at === endTick) return { ticks: times, cursors }
  }
}

export function rowPlanner(ir: Trials, graph: GameGraph, plan: ReplayPlan) {
  let eligible: boolean | undefined
  let active: RowPartition | undefined
  let cached = 0
  return (size: number): RowPartition | undefined => {
    const width = Math.min(size, ir.game.entities.length)
    if (ir.runs.length !== 1 || width < 2) return
    if (width === cached) return active
    cached = width
    active = undefined
    if (!(eligible ??= independent(ir, graph))) return
    const times = timeline(ir, plan)
    if (!times) return
    const parts: Trials[] = [],
      ranges: RowPartition['ranges'] = []
    const names = new Map<string, Set<string>>()
    for (const rule of graph.rules) {
      if (rule.trigger.kind !== 'event') return
      const set = names.get(rule.entity) ?? new Set<string>()
      set.add(rule.trigger.name)
      names.set(rule.entity, set)
    }
    for (let slot = 0; slot < width; slot++) {
      const start = Math.floor((slot * ir.game.entities.length) / width)
      const end = Math.floor(((slot + 1) * ir.game.entities.length) / width)
      const entities = ir.game.entities.slice(start, end)
      const missing = new Set(ir.runs[0].recording.inputs.map((x) => x.event))
      const local = new Set<string>()
      for (const row of entities) {
        local.add(row.id)
        if (missing.size) for (const name of names.get(row.id) ?? []) missing.delete(name)
      }
      if (missing.size) return
      const signals = ir.signals.filter((s) => local.has(s.entity!))
      // An unobserved partition still evaluates its entire program. The
      // protocol requires a nonempty projection; never publish this scratch column.
      if (!signals.length) {
        const first = entities[0].components[0]
        if (!first) return
        signals.push({ kind: 'ref', entity: entities[0].id, component: first.id })
      }
      ranges.push({ start, end })
      parts.push(freeze({ ...ir, game: { ...ir.game, entities }, signals }))
    }
    active = { parts, ranges, ...times }
    return active
  }
}

export function joinRows(ir: Trials, layout: RowPartition, traces: TrialTrace[]) {
  const columns = new Map<string, number[]>()
  for (const trace of traces) {
    if (
      !trace.complete ||
      trace.events.length ||
      trace.ticks.length !== layout.ticks.length ||
      trace.ticks.some((t, i) => t !== layout.ticks[i] || trace.cursors[i] !== layout.cursors[i])
    )
      return
    for (const [name, values] of Object.entries(trace.values)) columns.set(name, values)
  }
  const values: TrialTrace['values'] = {}
  for (const signal of ir.signals) {
    const name = keyOf(signal)
    const column = columns.get(name)
    if (!column) return
    values[name] = column
  }
  return { complete: true, ticks: layout.ticks, cursors: layout.cursors, values, events: [] }
}
