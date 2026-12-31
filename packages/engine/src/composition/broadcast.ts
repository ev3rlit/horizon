import * as z from 'zod'
import { canonical } from '../interval.js'
import type { SourcePath } from '../result.js'
import { rowLocal, type Layout, type Action } from './plan.js'
import type { Expression } from './schema.js'
import type { Simulation } from './simulation.js'

// A host journal observes a simulation without installing value listeners.
export const recordingSimulations = new WeakSet<Simulation>()

const reason = z.enum([
  'disabled',
  'size',
  'dependency',
  'effects',
  'target',
  'observer',
  'revision',
  'numeric',
  'capacity',
])
const path = z.array(z.union([z.string(), z.int().nonnegative()]))
const count = z.int().nonnegative()
export const broadcastPlanSchema = z.strictObject({
  event: z.string(),
  rows: count,
  eligible: z.boolean(),
  reason: reason.optional(),
  path,
})
export const broadcastStatsSchema = z.strictObject({
  scalar: count,
  batch: count,
  rows: count,
  peakBytes: count,
  last: z.enum(['scalar', 'batch']).optional(),
  excluded: z.strictObject({ reason, path }).optional(),
})
export type BroadcastStats = z.infer<typeof broadcastStatsSchema>
export type Exclusion = NonNullable<BroadcastStats['excluded']>
type Product = { factor: number; left: boolean }
type Batch = {
  slots: Int32Array
  derived?: Int32Array
  product?: Product
  repeats: number
  increment: boolean
}
type Selection = Batch | Exclusion

const input = (e: Expression) => typeof e !== 'number' && e.kind === 'payload' && !e.field
const own = (e: Expression, key: string) =>
  typeof e !== 'number' && e.kind === 'ref' && !e.path && !e.entity && e.component === key

function additions(e: Expression, key: string) {
  let n = 0
  while (typeof e !== 'number' && e.kind === 'add' && input(e.right)) {
    if (++n > 32) return 0
    e = e.left
  }
  return own(e, key) ? n : 0
}

function productOf(e: Expression, key: string): Product | undefined {
  if (typeof e === 'number' || e.kind !== 'multiply') return
  if (typeof e.left === 'number' && Number.isFinite(e.left) && own(e.right, key))
    return { factor: e.left, left: true }
  if (typeof e.right === 'number' && Number.isFinite(e.right) && own(e.left, key))
    return { factor: e.right, left: false }
}

// Prove the entire route, not a subset of matching declarations. After an edit
// slots may be sparse or recycled, so use only the current linked addresses.
function compile(layout: Layout, actions: readonly Action[]): Selection {
  const { store } = layout.link
  const exclude = (reason: Exclusion['reason'], path: SourcePath): Exclusion => ({
    reason,
    path: layout.place(path),
  })
  const first = actions[0].path
  const n = actions.length
  if (n < 32 || n > 8192) return exclude('size', first)
  const game = layout.header
  if (game.systems.length !== 1) return exclude('effects', game.systems.length ? ['systems', 1] : first)
  const system = game.systems[0]
  if (system.rules.length !== 1) return exclude('effects', ['systems', 0, 'rules', 1])
  const rule = system.rules[0]
  if (
    rule.trigger.kind !== 'event' ||
    rule.trigger.fields ||
    rule.trigger.target ||
    actions[0].event !== rule.trigger.name
  )
    return exclude('target', [...first, 'trigger'])
  if (game.queries?.length) return exclude('dependency', ['queries', 0])
  if (game.relationTypes?.length) return exclude('dependency', ['relationTypes', 0])
  if (game.processors?.length) return exclude('effects', ['processors', 0])
  const op = rule.effects[0]
  const at = [...first, 'effects', 0]
  if (op.kind !== 'increment' && op.kind !== 'set') return exclude('effects', at)
  if (rule.effects.length !== 1) return exclude('effects', [...first, 'effects', 1])
  if (op.target.kind !== 'ref' || op.target.entity || op.target.path)
    return exclude('dependency', [...at, 'target'])
  const key = op.target.component
  const increment = op.kind === 'increment'
  const repeats = increment ? Number(input(op.value)) : additions(op.value, key)
  if (!repeats) return exclude('dependency', [...at, 'value'])
  if (layout.entities.length !== n) return exclude('dependency', first)
  const slots = new Int32Array(n)
  let derived: Int32Array | undefined, product: Product | undefined
  for (let i = 0; i < n; i++) {
    const action = actions[i]
    const row = layout.entities[i]
    const { entity, rules } = row
    const info = rules[0]
    if (entity.rules.length) return exclude('effects', [...row.path, 'rules', 0])
    if (entity.relations?.length || entity.bases || entity.templates || entity.values || entity.omit)
      return exclude('dependency', row.path)
    if (
      entity.id !== action.entity ||
      rules.length !== 1 ||
      info.id !== action.id ||
      !rowLocal(info) ||
      info.writes.length !== 1 ||
      info.reads.length !== 1 ||
      info.writes[0] !== info.reads[0] ||
      action.instructions.length !== 1
    )
      return exclude('dependency', action.path)
    const instruction = action.instructions[0]
    if (instruction.kind !== op.kind) return exclude('effects', instruction.path)
    const slot = action.links[instruction.operand]
    const name = entity.id + '.' + key
    if (
      layout.slots.get(name) !== slot ||
      info.writes[0] !== name ||
      action.links.some((other) => other !== slot)
    )
      return exclude('dependency', instruction.path)
    slots[i] = slot
    const fields = entity.components
    const base = fields.findIndex((c) => c.id === key && c.kind === 'component')
    if (base < 0 || fields.length > 2 || row.slots.length !== fields.length)
      return exclude('dependency', [...row.path, 'components'])
    if (layout.bounds[slot]) return exclude('effects', [...row.path, 'components', base, 'bounds'])
    const next = layout.dependents[slot]
    if (fields.length === 1) {
      if (next.length || derived) return exclude('dependency', row.path)
      continue
    }
    const other = 1 - base
    const column = fields[other]
    const step = layout.steps[next[0]]
    const site = [...row.path, 'components', other]
    if (
      column.kind !== 'derive' ||
      next.length !== 1 ||
      step?.kind !== 'derive' ||
      step.slot !== layout.slots.get(entity.id + '.' + column.id) ||
      layout.dependents[step.slot].length
    )
      return exclude('dependency', site)
    const p = productOf(column.value, key)
    if (!p || (i && (p.factor !== product?.factor || p.left !== product.left)))
      return exclude('dependency', [...site, 'value'])
    if (!i) {
      derived = new Int32Array(n)
      product = p
    }
    derived![i] = step.slot
  }
  if (store.ranges.length || store.limits.length) return exclude('effects', first)
  return { slots, derived, product, repeats, increment }
}

const cache = new WeakMap<Layout, { token: object; routes: WeakMap<readonly Action[], Selection> }>()
export function broadcastFor(layout: Layout, actions: readonly Action[]) {
  let entry = cache.get(layout)
  if (entry?.token !== layout.token) {
    entry = { token: layout.token, routes: new WeakMap() }
    cache.set(layout, entry)
  }
  let plan = entry.routes.get(actions)
  if (!plan) {
    plan = compile(layout, actions)
    entry.routes.set(actions, plan)
  }
  return plan
}

export function broadcastPlans(layout: Layout, limit: number) {
  const reports: z.infer<typeof broadcastPlanSchema>[] = []
  for (const [event, route] of layout.link.store.events) {
    const actions = route.broadcast
    if (!actions?.length) continue
    const plan = broadcastFor(layout, actions)
    const rows = actions.length
    reports.push(
      'reason' in plan
        ? { event, rows, eligible: false, ...plan }
        : { event, rows, eligible: true, path: actions[0].path },
    )
    if (reports.length === limit) break
  }
  return reports
}

// Scratch and counters belong to the instance. A failed candidate never reaches
// the store. Scalar dispatch will reconstruct the original first fault and undo.
export class BroadcastRun {
  private scratch?: Float64Array
  readonly stats: BroadcastStats = { scalar: 0, batch: 0, rows: 0, peakBytes: 0 }

  scalar(reason: Exclusion['reason'], path: SourcePath) {
    const s = this.stats
    s.scalar++
    s.last = 'scalar'
    if (s.excluded?.reason !== reason || s.excluded.path !== path) s.excluded = { reason, path }
    return false
  }

  apply(
    layout: Layout,
    actions: readonly Action[],
    value: number,
    base: Float64Array,
    values: Float64Array,
    causes: string[],
    limit?: number,
  ) {
    const plan = broadcastFor(layout, actions)
    if ('reason' in plan) return this.scalar(plan.reason, plan.path)
    const { slots, derived, product, repeats, increment } = plan
    const n = slots.length
    const length = derived ? 2 * n : n
    if (limit !== undefined && (!Number.isSafeInteger(limit) || length * 8 > limit))
      return this.scalar('capacity', actions[0].path)
    if (!this.scratch || this.scratch.length < length) {
      try {
        this.scratch = new Float64Array(length)
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
        return this.scalar('capacity', actions[0].path)
      }
      this.stats.peakBytes = this.scratch.byteLength
    }
    const scratch = this.scratch
    for (let i = 0; i < n; i++) {
      const slot = slots[i]
      let x = increment ? base[slot] : values[slot]
      for (let j = 0; j < repeats; j++) {
        x += value
        if (!Number.isFinite(x)) {
          const at = actions[i].instructions[0].path
          // The first add is the deepest left operand of the source expression.
          if (increment) return this.scalar('numeric', at)
          const failure = [...at, 'value']
          for (let k = j + 1; k < repeats; k++) failure.push('left')
          return this.scalar('numeric', failure)
        }
      }
      scratch[i] = canonical(x)
      if (product && derived) {
        const y = product.left ? product.factor * x : x * product.factor
        if (!Number.isFinite(y))
          return this.scalar(
            'numeric',
            layout.place([...layout.pathOf(layout.names[derived[i]]), 'value']),
          )
        scratch[n + i] = canonical(y)
      }
    }
    // Each stage journals its base even on a no-op. Only changed effective
    // values receive a new cause, in the same order as publish() and settle().
    for (let i = 0; i < n; i++) {
      const slot = slots[i]
      const x = (base[slot] = scratch[i])
      if (values[slot] === x) continue
      values[slot] = x
      causes[slot] = actions[i].id
      if (derived) {
        const y = derived[i]
        if (values[y] !== scratch[n + i]) {
          values[y] = scratch[n + i]
          causes[y] = layout.names[y]
        }
      }
    }
    this.stats.batch++
    this.stats.rows += n
    this.stats.last = 'batch'
    return true
  }
}
