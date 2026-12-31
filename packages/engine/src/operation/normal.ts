import { z } from 'zod'
import { freeze, walkData } from '../declarations.js'
import { EngineFault, issue, schemaIssue, type SourcePath } from '../result.js'
import { expandCalls, freeLocals } from '../composition/functional.js'
import {
  valueSchema,
  type Operand,
  type Operation,
  type Scalar,
  type Value,
} from '../composition/record-language.js'
import {
  enter,
  freeNames,
  isNode,
  lower,
  mapChildren,
  renameRoot,
  rootOf,
} from '../composition/record-tree.js'

export const documentSchema = z.strictObject({
  kind: z.literal('operation'),
  version: z.literal(1),
  value: valueSchema,
  views: z.record(z.string(), valueSchema),
})
/** The saved form of an operation. Its value is a graph: a collection used in
 * several places is written once under views. Two declarations with the same
 * meaning have the same document, however they were written. */
export type Document<T = unknown> = Readonly<{
  kind: 'operation'
  version: 1
  value: Scalar | Operation<T>
  views: Readonly<Record<string, Value>>
}>
export type Declaration<T = any> = Operation<T> | Document<T>
export type Normal = {
  document: Document
  /** Where each node of the document was written. */
  origins: ReadonlyMap<object, SourcePath>
  /** Expanded marker locations are additional build evidence. Runtime errors
   * retain the ordinary normalized source paths. */
  expanded?: ReadonlyMap<string, Expansion>
  /** Every place that uses a view. */
  uses: Readonly<Record<string, readonly SourcePath[]>>
}

type Expansion = { path: SourcePath; calls: SourcePath[] }
type Markers = {
  origins: WeakMap<object, SourcePath>
  calls: Set<string>
  expanded: Map<string, Expansion>
}
const maxNodes = 250_000
const host = ['input', 'tick', 'seed']
function fault(code: string, path: SourcePath, name: string, message?: string): never {
  throw new EngineFault(
    issue(code, { phase: 'compile', path, context: { name }, ...(message && { message }) }),
  )
}
// The parsed copy is detached, so freezing it never affects the author.
// A union of node shapes cannot say which branch was meant. Descend to the
// deepest node that is still invalid, so the path leads to the mistake.
function check(value: unknown, path: SourcePath): Value {
  const parsed = valueSchema.safeParse(value)
  if (parsed.success) return parsed.data
  if (isNode(value)) {
    let children: [Value, SourcePath][] = []
    try {
      mapChildren(value, (child, at) => {
        children.push([child, at])
        return child
      })
    } catch {
      children = []
    }
    for (const [child, at] of children) check(child, [...path, ...at])
  }
  throw new EngineFault(schemaIssue(parsed.error, path))
}

// Name a binder by how many binders its own body contains. The name depends
// only on the node, so a collection keeps its text wherever it is used and an
// inner name can never hide an outer one.
function levels(views: Readonly<Record<string, Value>>) {
  const known = new WeakMap<object, readonly [height: number, level: number]>()
  function measure(node: Value): readonly [number, number] {
    if (!isNode(node)) return [0, 0]
    const found = known.get(node)
    if (found) return found
    // A cycle ends here. The walk that follows reports it.
    known.set(node, [0, 0])
    if ('view' in node) {
      const shared = Object.hasOwn(views, node.view) ? measure(views[node.view]) : ([0, 0] as const)
      known.set(node, shared)
      return shared
    }
    let height = 0,
      level = 0
    mapChildren(node, (child, _, bound) => {
      const [inner] = measure(child)
      height = Math.max(height, inner)
      if (bound.length) level = Math.max(level, inner)
      return child
    })
    if ('let' in node || 'select' in node) height = Math.max(height, level + 1)
    const result = [height, level] as const
    known.set(node, result)
    return result
  }
  return (node: Value) => measure(node)[1]
}

function canonicalize(
  root: Value,
  views: Readonly<Record<string, Value>>,
  start: SourcePath,
  slots: ReadonlySet<string>,
  markers?: Markers,
) {
  const origins = new Map<object, SourcePath>()
  const level = levels(views)
  const visiting = new Set<string>()
  let nodes = 0
  function walk(node: Value, scope: ReadonlyMap<string, string>, path: SourcePath): Value {
    if (++nodes > maxNodes) fault('declaration.limit', path, 'nodes')
    if (!isNode(node)) return node
    if ('view' in node) {
      const { view, input } = node
      if (!Object.hasOwn(views, view)) fault('operation.unbound', path, view)
      if (visiting.has(view)) fault('operation.cycle', path, view)
      if (!(input && typeof input === 'object' && 'read' in input && input.read === 'input'))
        fault('operation.view', path, view, 'A shared view reads the same inputs as its operation')
      visiting.add(view)
      const value = walk(views[view], new Map(), ['views', view])
      visiting.delete(view)
      return value
    }
    let result: Exclude<Value, Scalar>
    if ('read' in node) {
      const root = rootOf(node.read)
      const name = scope.get(root)
      if (name === undefined && !host.includes(root))
        fault('operation.unbound', path, root, 'Unknown name ' + root)
      if (name === undefined && root === 'input') {
        const slot = node.read.split('.')[1]
        if (slot === undefined || !slots.has(slot))
          fault('operation.input', path, slot ?? root, 'Unknown input ' + (slot ?? root))
      }
      result = { read: name === undefined ? node.read : renameRoot(node.read, name) }
    } else {
      const index = level(node) || ''
      result = mapChildren(
        node,
        (child, at, bound) => walk(child, enter(scope, bound), [...path, ...at]),
        (_, role) => role + index,
      )
    }
    if (markers) {
      const original = markers.origins.get(node)
      if (original) {
        const base = path[0] === 'views' ? path.slice(0, 2) : start
        const source = [...base, ...original]
        const calls: SourcePath[] = []
        for (let n = base.length; n < source.length; n++) {
          const parent = source.slice(0, n)
          if (markers.calls.has(JSON.stringify(parent))) calls.push(parent)
        }
        markers.expanded.set(JSON.stringify(path), { path: source, calls })
      }
    }
    origins.set(result, path)
    return result
  }
  return { value: walk(root, new Map(), start), origins }
}

/** Write a collection once when it is used twice, or when each row of another
 * collection would evaluate it again. */
function share(root: Value, origins: Map<object, SourcePath>) {
  type Use = { paths: SourcePath[]; lift: boolean; name?: string }
  const found = new Map<string, Use>()
  const closed = (node: Value) => [...freeNames(node)].every((name) => host.includes(name))
  const keys = new WeakMap<object, string>()
  function count(node: Value, repeated: boolean) {
    if (!isNode(node)) return
    let again = repeated
    if ('select' in node && closed(node)) {
      const key = JSON.stringify(node)
      keys.set(node, key)
      const path = origins.get(node)!
      const use = found.get(key)
      if (use) {
        use.lift = true
        use.paths.push(path)
        return
      }
      found.set(key, { paths: [path], lift: repeated })
      again = false
    }
    mapChildren(node, (child, _, bound) => {
      count(child, again || (bound.length > 0 && !('let' in node)))
      return child
    })
  }
  count(root, false)
  const views: Record<string, Value> = {}
  const uses: Record<string, SourcePath[]> = {}
  let total = 0
  function build(node: Value): Value {
    if (!isNode(node)) return node
    const use = found.get(keys.get(node) ?? '')
    if (!use?.lift) return rebuild(node)
    if (!use.name) {
      use.name = 'shared' + ++total
      uses[use.name] = use.paths
      views[use.name] = null
      views[use.name] = rebuild(node)
    }
    const link: Value = { view: use.name, input: { read: 'input' } }
    origins.set(link, origins.get(node)!)
    return link
  }
  function rebuild(node: Exclude<Value, Scalar>): Value {
    const result = mapChildren(node, build)
    origins.set(result, origins.get(node)!)
    return result
  }
  return { value: build(root), views, uses }
}

const isDocument = (source: unknown): source is Document =>
  !!source && typeof source === 'object' && 'kind' in source && source.kind === 'operation'

/** Bring any way of writing a calculation to one form. Nothing is evaluated. */
export function normalize(
  source: Declaration | Operand,
  slots: ReadonlySet<string>,
  sharing = true,
  trace = false,
): Normal {
  let calls = false
  const invoked = trace ? new Set<string>() : undefined
  walkData(source, {
    checked(value, path) {
      if (invoked && value === 'metricCall' && path.at(-1) === 'op')
        invoked.add(JSON.stringify(path.slice(0, -1)))
      if ((value === 'metricCall' || value === 'metricName') && path.at(-1) === 'op') calls = true
    },
  })
  let root: Value,
    views: Readonly<Record<string, Value>> = {},
    start: SourcePath = []
  if (isDocument(source)) {
    const version: number = source.version
    if (version !== 1) fault('operation.version', ['version'], String(version))
    const { value, views: named, ...rest } = source
    documentSchema.pick({ kind: true, version: true }).parse(rest)
    if (!named || typeof named !== 'object') fault('operation.view', ['views'], 'views')
    root = value as Value
    views = named
    start = ['value']
  } else root = lower(source as Operand)
  for (const id of freeLocals([root, ...Object.values(views)]))
    fault('function.unbound', start, id, 'Missing argument ' + id)
  const markers: Markers | undefined =
    calls && invoked ? { origins: new WeakMap(), calls: invoked, expanded: new Map() } : undefined
  const expand = (value: Value, path: SourcePath) => {
    const parsed = check(value, path)
    return calls ? expandCalls(parsed, { stripNames: true, origins: markers?.origins }) : parsed
  }
  root = expand(root, start)
  views = Object.fromEntries(
    Object.entries(views).map(([name, view]) => [name, expand(view, ['views', name])]),
  )
  const { value, origins } = canonicalize(root, views, start, slots, markers)
  const shared = sharing ? share(value, origins) : { value, views: {}, uses: {} }
  const document = freeze({
    kind: 'operation' as const,
    version: 1 as const,
    value: shared.value as Document['value'],
    views: shared.views,
  })
  return { document, origins, uses: freeze(shared.uses), ...(markers && { expanded: markers.expanded }) }
}
