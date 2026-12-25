// Each intermediate image has exactly one producer. Express a write after a
// read as a new image, so an input can never alias its own output in a pass.
export interface RenderPass<Frame> {
  name: string
  reads?: readonly string[]
  writes: readonly string[]
  run(frame: Frame): void
}

export interface Lifetime {
  readonly name: string
  readonly writer: string | null
  readonly first: number
  readonly last: number
  readonly slot: string | null
}

export interface RenderPlan<Frame> {
  readonly passes: readonly string[]
  readonly resources: readonly Lifetime[]
  run(frame: Frame): void
}

// Compilation is a stage/view change operation, never part of a steady frame.
// Only targets explicitly declared compatible by the backend may share storage.
export function compileGraph<Frame>(
  passes: readonly RenderPass<Frame>[],
  outputs: readonly string[],
  options: {
    inputs?: readonly string[]
    transient?: ReadonlyMap<string, string>
  } = {},
): RenderPlan<Frame> {
  const inputs = new Set(options.inputs)
  const names = new Set<string>()
  const writers = new Map<string, RenderPass<Frame>>()
  if (!outputs.length) throw new Error('Render graph needs an output')
  for (const pass of passes) {
    if (names.has(pass.name)) throw new Error(`Duplicate pass: ${pass.name}`)
    if (!pass.writes.length) throw new Error(`No output: ${pass.name}`)
    names.add(pass.name)
    for (const name of pass.writes) {
      if (inputs.has(name) || writers.has(name)) throw new Error(`Duplicate writer: ${name}`)
      writers.set(name, pass)
    }
  }
  for (const name of options.transient?.keys() ?? [])
    if (!writers.has(name)) throw new Error(`Unknown transient: ${name}`)

  // First visit the requested outputs. Validate even the unreachable branches
  // so a later live switch cannot activate a malformed subgraph.
  const visiting = new Set<string>()
  const order: RenderPass<Frame>[] = []
  const visited = new Set<string>()
  function visit(name: string) {
    if (inputs.has(name)) return
    const pass = writers.get(name)
    if (!pass) throw new Error(`Missing producer: ${name}`)
    if (visited.has(pass.name)) return
    if (visiting.has(pass.name)) throw new Error(`Render graph cycle at ${pass.name}`)
    visiting.add(pass.name)
    for (const input of pass.reads ?? []) visit(input)
    visiting.delete(pass.name)
    visited.add(pass.name)
    order.push(pass)
  }
  outputs.forEach(visit)
  const active = order.length
  for (const name of writers.keys()) visit(name)
  order.length = active

  // Last use is inclusive. Exported images must survive the final pass even
  // if the frame also consumes them internally.
  const last = new Map<string, number>()
  order.forEach((pass, i) => {
    for (const input of pass.reads ?? []) last.set(input, i)
  })
  for (const name of outputs) last.set(name, active)
  const resources: Lifetime[] = []
  const slots = new Map<string, number[]>()
  function schedule(name: string, writer: string | null, first: number) {
    const end = last.get(name) ?? first
    const kind = options.transient?.get(name)
    let slot: string | null = null
    if (kind !== undefined) {
      const ends = slots.get(kind) ?? []
      let index = ends.findIndex((previous) => previous < first)
      if (index < 0) index = ends.length
      ends[index] = end
      slots.set(kind, ends)
      slot = `${kind}#${index}`
    }
    resources.push({ name, writer, first, last: end, slot })
  }
  for (const name of inputs) if (last.has(name)) schedule(name, null, -1)
  order.forEach((pass, i) => {
    for (const output of pass.writes) schedule(output, pass.name, i)
  })
  return {
    passes: order.map((pass) => pass.name),
    resources,
    run(frame) {
      for (const pass of order) pass.run(frame)
    },
  }
}

// A pool belongs to a single stage. Multiple compiled views of that stage
// acquire by physical slot; a replacement stage never borrows a live texture.
export class TargetPool<T extends { dispose(): void }> {
  private readonly targets = new Map<string, T>()
  acquire(plan: Pick<RenderPlan<unknown>, 'resources'>, name: string, create: () => T) {
    const slot = plan.resources.find((resource) => resource.name === name)?.slot
    if (!slot) throw new Error(`No transient target: ${name}`)
    let target = this.targets.get(slot)
    if (!target) {
      target = create()
      this.targets.set(slot, target)
    }
    return target
  }
  get size() {
    return this.targets.size
  }
  dispose() {
    for (const target of this.targets.values()) target.dispose()
    this.targets.clear()
  }
}
