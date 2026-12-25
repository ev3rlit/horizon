import { sameData } from '../declarations.js'
import type { Invocation, LinkedContexts } from './compile.js'
import { invalid, validateValue, type ContextValue } from './schema.js'

export type Supply = { provider: string | null; value: ContextValue }
export interface Cell extends Supply {
  version: number
  evaluations: number
  reads: ReadonlySet<string>
  invocation?: Invocation
}
export interface Evaluation {
  patch: Map<string, Cell>
  changed: Set<string>
  invalidated: Set<string>
  evaluated: Set<string>
  get: (key: string) => Cell
}

const none = new Set<string>()
/** A graph owns the last settled values and the reverse index of actual reads.
 * Speculation touches only the delta. No failed evaluation can change live edges. */
export class Graph {
  private readonly cells = new Map<string, Cell>()
  private readonly consumers = new Map<string, Set<string>>()
  constructor(
    private readonly plan: LinkedContexts,
    private readonly captureCalls = false,
  ) {}
  get(key: string) {
    const cell = this.cells.get(key)
    if (!cell) invalid('missing', ['read', key], {}, 'runtime')
    return cell
  }
  stage(supplies: ReadonlyMap<string, Supply>, full = false): Evaluation {
    const patch = new Map<string, Cell>(),
      changed = new Set<string>()
    for (const [key, next] of supplies) {
      const previous = this.cells.get(key)
      const difference = !previous || !sameData(next.value, previous.value)
      if (difference) changed.add(key)
      if (difference || next.provider !== previous?.provider)
        patch.set(key, { ...next, version: (previous?.version ?? 0) + 1, evaluations: 0, reads: none })
    }
    const get = (key: string) => patch.get(key) ?? this.get(key)
    const invalidated = new Set<string>(),
      evaluated = new Set<string>()
    if (full || !this.cells.size) {
      for (const id of this.plan.calculations.keys()) invalidated.add(id)
    } else {
      const mark = (key: string) => {
        for (const id of this.consumers.get(key) ?? none) invalidated.add(id)
      }
      for (const key of changed) mark(key)
      // Set iteration includes newly inserted downstream readers.
      for (const key of invalidated) mark(key)
    }
    const running = new Set<string>(),
      checked = new Set<string>()
    const evaluate = (key: string) => {
      if (checked.has(key)) return
      const node = this.plan.calculations.get(key)!
      if (running.has(key)) invalid('cycle', node.path, { chain: [...running, key] }, 'runtime')
      if (running.size >= 256) invalid('depth', node.path, {}, 'runtime')
      running.add(key)
      const reads = new Set<string>()
      let invocation: Invocation | undefined
      const value = node.run(
        (input) => {
          reads.add(input)
          if (invalidated.has(input)) evaluate(input)
          return get(input).value
        },
        this.captureCalls
          ? (call) => {
              invocation = call
            }
          : undefined,
      )
      running.delete(key)
      validateValue(node.field, value, node.path)
      const prev = this.cells.get(key)
      const difference = !prev || !sameData(value, prev.value)
      if (difference) changed.add(key)
      const cell: Cell = {
        provider: null,
        value,
        reads,
        evaluations: (prev?.evaluations ?? 0) + 1,
        version: (prev?.version ?? 0) + Number(difference),
      }
      if (invocation) cell.invocation = invocation
      patch.set(key, cell)
      evaluated.add(key)
      checked.add(key)
    }
    // Visit previous dependencies first. A newly selected branch can request a
    // different order, in which case evaluate follows its actual reads directly.
    const verify = (key: string) => {
      if (checked.has(key)) return
      const prev = this.cells.get(key)
      if (!full && prev) {
        let dirty = false
        for (const dep of prev.reads) {
          if (invalidated.has(dep)) verify(dep)
          if (changed.has(dep)) dirty = true
        }
        if (!dirty) checked.add(key)
      }
      evaluate(key)
    }
    for (const key of invalidated) verify(key)
    return { patch, changed, invalidated, evaluated, get }
  }
  accept({ patch }: Evaluation) {
    for (const [key, node] of patch) {
      const before = this.cells.get(key)?.reads ?? none
      for (const dep of before) {
        if (node.reads.has(dep)) continue
        const active = this.consumers.get(dep)!
        active.delete(key)
        if (!active.size) this.consumers.delete(dep)
      }
      for (const dep of node.reads) {
        if (before.has(dep)) continue
        let active = this.consumers.get(dep)
        if (!active) this.consumers.set(dep, (active = new Set()))
        active.add(key)
      }
      this.cells.set(key, node)
    }
  }
  readers(key: string) {
    return [...(this.consumers.get(key) ?? none)]
  }
  clear() {
    this.cells.clear()
    this.consumers.clear()
  }
}
