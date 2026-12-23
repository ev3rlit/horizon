import { linkContexts } from '../context/compile.js'
import { validateValue } from '../context/schema.js'
import { isTemperature, resultUnit, type Unit } from '../units/catalog.js'
import { invalid, type MetricIR } from './schema.js'
import type { MetricValue } from './query.js'

/** Unitless game quantities keep their declared meaning (e.g. kills per second).
 * Physical quantities must have a representation in the shared unit catalog. */
export function viewUnit(ir: MetricIR, key: string): Unit | undefined {
  const i = ir.views.findIndex((v) => v.id === key)
  if (i === -1) {
    const field = ir.derived.find((v) => v.id === key)
    if (!field) invalid('view', ['view'], { key })
    return field.unit
  }
  const { metric, op } = ir.views[i]
  const unit = ir.instruments.find((s) => s.id === metric)?.unit
  if (!unit || op === 'count') return
  const path = ['views', i, 'op']
  if (op === 'variance') return resultUnit('times', unit, unit, path)
  if (op === 'rate') return resultUnit('per', unit, 's', path)
  if (op === 'delta' && unit === 'normalized') return 'ratio'
  if ((op === 'delta' || op === 'stddev') && isTemperature(unit)) return 'deltaK'
  return unit
}

/** Reuse the context expression linker, including arithmetic, units and branch
 * selection. Missing samples propagate only along actually evaluated reads. */
export function linkDerived(ir: MetricIR) {
  const boundary = ir.clock === 'simulation' ? 'tick' : 'frame'
  const inputs = ir.views.map(({ id }) => {
    const unit = viewUnit(ir, id)
    return { id, type: 'number', default: 0, boundary, ...(unit && { unit }) }
  })
  if (!ir.derived.length) return () => {}
  const derived = ir.derived.map(({ id, unit, value }) => ({
    id,
    value,
    type: 'number',
    boundary,
    ...(unit && { unit }),
  }))
  const linked = linkContexts({ version: 1, inputs, derived })
  const guards = new Map(ir.derived.map(({ id, whenPositive }) => [id, whenPositive]))
  // A metric can be referenced before its declaration. Visit every possible
  // edge (including guards) before a gameplay event can reach the graph.
  const order: string[] = [],
    done = new Set<string>(),
    stack = new Set<string>()
  function visit(id: string) {
    const node = linked.calculations.get(id)
    if (!node || done.has(id)) return
    if (stack.has(id)) invalid('cycle', node.path, { chain: [...stack, id] }, 'compile')
    stack.add(id)
    const guard = guards.get(id)
    if (guard) {
      if (!linked.fields.has(guard))
        invalid('view', [...node.path.slice(0, -1), 'whenPositive'], { guard }, 'compile')
      visit(guard)
    }
    for (const key of node.possible) visit(key)
    stack.delete(id)
    order.push(id)
    done.add(id)
  }
  for (const { id } of derived) visit(id)
  const missing = Symbol()
  return (values: Record<string, MetricValue>) => {
    function read(key: string) {
      const value = values[key]
      if (value === null) throw missing
      return value
    }
    for (const key of order) {
      const node = linked.calculations.get(key)!
      const guard = guards.get(key)
      try {
        if (guard && read(guard) <= 0) {
          values[key] = null
          continue
        }
        const value = node.run(read)
        validateValue(node.field, value, node.path)
        values[key] = value as number
      } catch (error) {
        if (error !== missing) throw error
        values[key] = null
      }
    }
  }
}
