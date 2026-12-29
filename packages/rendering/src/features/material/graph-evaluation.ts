import { canonical } from '../../ir/data'
import { bakeMaterial, type MaterialGrid } from './bake'
import type { SampleInstruction } from './sample'
import { projectionInput, type MaterialPlan } from './source'
import { hashText } from '../../shader/hash'

// Keep a small, session-local set of CPU planes. A plane contains one immutable register
// per sample. No transient pointers from a failed or cancelled bake are installed.
const maxRegisters = 64 * 1024
type Plane = NonNullable<SampleInstruction['store']>

// Choose reusable cuts before execution. In a long chain of paint and polish
// operations, storing only the last N steps would evict all underlying patterns.
function reusable(plan: MaterialPlan, keys: string[], capacity: number) {
  if (capacity < 1) return new Set<string>()
  const rank = new Map<string, number>()
  function prefer(i: number, weight: number) {
    const item = plan.steps[i]
    if (!item.args.length) return
    const key = keys[i]
    rank.set(key, Math.max(weight, rank.get(key) ?? 0))
  }
  const uses = new Map<string, number>()
  for (const [i, s] of plan.steps.entries()) {
    prefer(i, 1)
    for (const a of s.args) {
      const key = keys[a]
      uses.set(key, (uses.get(key) ?? 0) + 1)
      if (s.output === 'surface' && plan.steps[a].output !== 'surface') prefer(a, 100)
      else if (s.args.length > 1) prefer(a, 3)
    }
  }
  for (const [key, n] of uses)
    if (n > 1 && rank.has(key)) rank.set(key, Math.max(rank.get(key)!, 10 + n))
  prefer(plan.steps.length - 1, 10000)
  return new Set(
    [...rank]
      .sort((a, b) => b[1] - a[1])
      .slice(0, capacity)
      .map(([key]) => key),
  )
}
// Use projected inputs for CPU reads. In particular a polish edit need not
// recompute a calibrated pigment that reads the underlying surface's color.
function registerKeys(plan: MaterialPlan, grid: MaterialGrid, dimension: string) {
  const rewritten = new Set<number>(),
    keys: string[] = []
  for (const [index, step] of plan.steps.entries()) {
    const projection = projectionInput(plan.steps, index)
    if (projection !== undefined) {
      rewritten.add(index)
      keys.push(hashText(canonical(['read', step.op, keys[projection]])))
    } else if (step.op !== 'device' && step.args.some((a) => rewritten.has(a))) {
      rewritten.add(index)
      keys.push(
        hashText(
          canonical([
            'sample',
            step.op,
            step.version,
            step.literals,
            step.output,
            step.args.map((a) => keys[a]),
          ]),
        ),
      )
    } else {
      keys.push(hashText(canonical([dimension, step.key, step.reads.map((id) => grid.inputs?.[id])])))
    }
  }
  return keys
}

export function createGraphEvaluator() {
  const cache = new Map<string, Plane>()
  let registers = 0
  let last = { executed: 0, reused: 0, common: 0, pruned: 0 }
  function evaluate(plan: MaterialPlan, grid: MaterialGrid, profile = false) {
    const size = grid.region ?? grid
    const count = size.width * size.height * (grid.samples ?? 1)
    const dimension = canonical([grid.width, grid.height, grid.region, grid.samples, grid.extentM])
    const first = new Map<string, number>()
    const keys = registerKeys(plan, grid, dimension)
    const retain = reusable(plan, keys, Math.floor(maxRegisters / count))
    const run: SampleInstruction[] = plan.steps.map(() => ({ skip: true }))
    keys.forEach((key, i) => {
      if (!first.has(key)) first.set(key, i)
    })
    const stats = { executed: 0, reused: 0, common: 0, pruned: 0 }
    const pending = new Map<string, Plane>()
    function demand(i: number) {
      if (!run[i].skip) return
      const op: SampleInstruction = (run[i] = {})
      const key = keys[i],
        prior = first.get(key)!
      if (prior !== i) {
        demand(prior)
        op.alias = prior
        stats.common++
        return
      }
      const cached = !profile && cache.get(key)
      if (cached) {
        cache.delete(key)
        cache.set(key, cached)
        op.load = cached
        stats.reused++
        return
      }
      const step = plan.steps[i]
      if (profile) op.measure = { ms: 0, bytes: 0 }
      else if (retain.has(key)) {
        op.store = []
        pending.set(key, op.store)
      }
      stats.executed++
      step.args.forEach(demand)
    }
    demand(run.length - 1)
    stats.pruned = run.filter((op) => op.skip).length
    const tile = bakeMaterial(plan.surface, grid, run)
    for (const [key, plane] of pending) {
      while (registers + plane.length > maxRegisters) {
        const oldest = cache.keys().next().value!
        registers -= cache.get(oldest)!.length
        cache.delete(oldest)
      }
      cache.set(key, plane)
      registers += plane.length
    }
    last = stats
    return { tile, run, stats }
  }
  return {
    sample: (plan: MaterialPlan, grid: MaterialGrid) => evaluate(plan, grid).tile,
    profile(plan: MaterialPlan, grid: MaterialGrid) {
      const start = performance.now()
      const { run, stats, tile } = evaluate(plan, grid, true)
      const ms = performance.now() - start
      const costs = plan.origins.map((origin) => {
        const steps = origin.steps.map((i) => run[i])
        return {
          call: origin.call,
          use: origin.use,
          ms: steps.reduce((sum, op) => sum + (op.measure?.ms ?? 0), 0),
          registerBytes: steps.reduce((sum, op) => sum + (op.measure?.bytes ?? 0), 0),
          executed: steps.filter((op) => !!op.measure).length,
          common: steps.filter((op) => op.alias !== undefined).length,
        }
      })
      return { ms, stats, costs, outputBytes: tile.planes.reduce((sum, p) => sum + p.byteLength, 0) }
    },
    status: () => ({ ...last, registers, planes: cache.size }),
    clear() {
      cache.clear()
      registers = 0
    },
  }
}
