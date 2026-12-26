import { frequencyGrid, type Frequency } from '../chrono/frequency.js'
import { exactTicks } from '../chrono/ticks.js'
import { DependencyCycle, executionOrder } from '../composition/graph.js'
import { freeze } from '../declarations.js'
import type { SourcePath } from '../result.js'
import { get, invalid } from './schema.js'
import type { ExecutionDocument, Group, Path, Read, Ref, Registry, Unit, Work } from './types.js'

export type Port = {
  slot: number
  name: string
  clock: string
  contract: string
  producer?: Node
}
export type Node = {
  path: Path
  origin: SourcePath
  key: string
  parents: string[]
  unit: Unit
  work: Work
  rate?: Frequency
  cause?: Port
  reads: { name: string; read: Read; port: Port }[]
  outputs: Map<string, Port>
  dependencies: Set<Node>
}
export type Graph = {
  document: ExecutionDocument
  registry: Registry
  clocks: Map<string, Node[]>
  groups: Set<string>
  ports: Port[]
  sources: Map<string, Port>
}

function frequency(trigger: Unit['when'], path: SourcePath) {
  if (trigger.kind !== 'frequency') return
  const window = exactTicks(trigger.window)
  if (window === undefined) invalid('schedule.window', [...path, 'window'])
  if (trigger.count * 1000 > window) invalid('schedule.frequency', [...path, 'count'])
  return frequencyGrid(trigger.count, window)
}

// A faster grid contains every slower beat when the ratio is an integer,
// even if neither grid has a period representable by an integer tick.
function subset(a: Frequency, b: Frequency) {
  return (BigInt(a.count) * BigInt(b.window)) % (BigInt(b.count) * BigInt(a.window)) === 0n
}
type Resolve = (ref: Ref, path: SourcePath) => Port
type Exports = Map<string, () => Port>

export function link(document: ExecutionDocument, registry: Registry): Graph {
  const groups = new Set<string>(),
    ports: Port[] = [],
    sources = new Map<string, Port>()
  const nodes = new Map<string, Node>()
  const deferred: (() => void)[] = []
  const graph: Graph = { document, registry, groups, ports, sources, clocks: new Map() }
  function output(name: string, clock: string, contract: string, path: SourcePath, producer?: Node) {
    if (!get(registry.contracts, contract)) invalid('execution.contract', path, { contract })
    const port = { slot: ports.length, name, clock, contract, producer }
    ports.push(port)
    return port
  }
  for (const name of Object.keys(document.sources).sort()) {
    const source = document.sources[name]
    sources.set(name, output(name, source.clock, source.contract, ['sources', name]))
  }
  function dependency(node: Node, port: Port, path: SourcePath, kind: 'event' | 'value', mode?: Read) {
    const details = { source: port.producer?.key ?? port.name, target: node.key }
    if (registry.contracts[port.contract] !== kind) invalid('execution.contract', path, details)
    if (node.unit.clock !== port.clock || mode?.map) {
      const map = mode?.map && get(document.maps, mode.map)
      if (
        !map ||
        port.producer ||
        mode?.mode !== 'hold' ||
        map.from !== port.clock ||
        map.to !== node.unit.clock ||
        map.from === map.to
      )
        invalid('execution.clock', path, details)
    }
    if (
      mode?.mode === 'same' &&
      (!node.rate || !port.producer?.rate || !subset(port.producer.rate, node.rate))
    )
      invalid('execution.cadence', path, details)
    if (port.producer && mode?.mode !== 'before') node.dependencies.add(port.producer)
  }
  function connect(node: Node, resolve: Resolve) {
    const { unit, work, origin } = node
    const trigger = unit.when
    if (trigger.kind === 'event' || trigger.kind === 'change') {
      const path = [...origin, 'when', 'from']
      node.cause = resolve(trigger.from, path)
      dependency(node, node.cause, path, trigger.kind === 'event' ? 'event' : 'value')
    }
    for (const name of Object.keys(work.inputs)) {
      if (!get(unit.reads, name)) invalid('execution.input', [...origin, 'reads', name])
    }
    for (const [name, read] of Object.entries(unit.reads)) {
      const path = [...origin, 'reads', name]
      const port = resolve(read.from, [...path, 'from'])
      if (
        (read.mode === 'before' && !read.initial) ||
        (read.initial && read.mode !== 'hold' && read.mode !== 'before')
      )
        invalid('execution.initial', [...path, 'initial'])
      if (get(work.inputs, name) !== port.contract)
        invalid('execution.contract', path, { actual: port.contract })
      if (read.mode === 'windowOf' && !node.rate) invalid('execution.cadence', path)
      dependency(node, port, path, read.mode === 'windowOf' ? 'event' : 'value', read)
      node.reads.push({ name, read, port })
    }
  }
  function expand(
    group: Group,
    path: string[],
    origin: SourcePath,
    ancestors: string[],
    parent: Resolve,
  ): Exports {
    const key = path.join('.')
    groups.add(key)
    const parents = group.pause === 'inherit' ? [...ancestors, key] : [key]
    const children = new Map<string, Exports>()
    const inputs = new Map<string, () => Port>()
    const resolve: Resolve = (ref, at) => {
      const binding = ref.child ? children.get(ref.child)?.get(ref.port) : inputs.get(ref.port)
      if (!binding)
        invalid('execution.reference', at, { group: key, child: ref.child ?? '', port: ref.port })
      return binding()
    }
    function aliases(
      table: Group['inputs'],
      kind: 'inputs' | 'outputs',
      find: Resolve,
      aliases: Exports,
    ) {
      for (const [name, ref] of Object.entries(table)) {
        const at = [...origin, kind, name]
        let resolving = false,
          cached: Port | undefined
        const load = () => {
          if (cached) return cached
          if (resolving) invalid('execution.cycle', at)
          resolving = true
          cached = find(ref, at)
          return cached
        }
        aliases.set(name, load)
        deferred.push(load)
      }
    }
    aliases(group.inputs, 'inputs', parent, inputs)
    group.children.forEach((item, i) => {
      const local = [...path, item.id],
        at = [...origin, 'children', i]
      if (children.has(item.id)) invalid('execution.duplicate', [...at, 'id'], { id: item.id })
      if (item.kind === 'group') {
        children.set(item.id, expand(item, local, at, parents, resolve))
        return
      }
      const work = get(registry.work, item.work)
      if (!work) invalid('execution.work', [...at, 'work'], { work: item.work })
      const node: Node = {
        unit: item,
        work,
        parents,
        key: local.join('.'),
        path: freeze(local),
        origin: at,
        rate: frequency(item.when, [...at, 'when']),
        reads: [],
        outputs: new Map(),
        dependencies: new Set(),
      }
      const exports: Exports = new Map()
      for (const name of Object.keys(work.outputs).sort()) {
        const contract = work.outputs[name]
        const port = output(name, item.clock, contract, [...at, 'work', 'outputs', name], node)
        node.outputs.set(name, port)
        exports.set(name, () => port)
      }
      nodes.set(node.key, node)
      children.set(item.id, exports)
      deferred.push(() => connect(node, resolve))
    })
    const exports: Exports = new Map()
    aliases(group.outputs, 'outputs', resolve, exports)
    return exports
  }
  expand(document.root, [document.root.id], ['root'], [], (ref, path) => {
    const src = sources.get(ref.port)
    if (!src || ref.child) invalid('execution.reference', path, { port: ref.port })
    return src
  })
  for (const resolve of deferred) resolve()
  const deps = new Map([...nodes].map(([k, n]) => [k, [...n.dependencies].map((d) => d.key)]))
  let order: string[]
  try {
    order = executionOrder(deps)
  } catch (e) {
    if (e instanceof DependencyCycle)
      invalid('execution.cycle', nodes.get(e.cycle[0])!.origin, { cycle: e.cycle })
    throw e
  }
  const writes = new Map<string, Node>()
  for (const key of order) {
    const node = nodes.get(key)!
    const clock = node.unit.clock
    const lane = graph.clocks.get(clock) ?? []
    if (lane.length && lane[0].parents[0] !== node.parents[0])
      invalid('execution.pause', node.origin, { clock })
    lane.push(node)
    graph.clocks.set(clock, lane)
    for (const name of node.work.writes)
      registerWrite(writes, JSON.stringify([node.path.slice(0, -1), name]), node)
  }
  return graph
}

/** Consecutive writers must already be ordered by a non-delayed edge. */
export function registerWrite(writes: Map<string, Node>, target: string, node: Node) {
  const previous = writes.get(target)
  if (previous) {
    const ancestors = new Set(node.dependencies)
    for (const next of ancestors) {
      if (next === previous) break
      for (const input of next.dependencies) ancestors.add(input)
    }
    if (node.unit.clock !== previous.unit.clock || !ancestors.has(previous))
      invalid('execution.writeConflict', node.origin, { target, first: previous.key, second: node.key })
  }
  writes.set(target, node)
}
