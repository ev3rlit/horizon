import { EngineFault, issue, type SourcePath } from '../result.js'
import type { Operand, Operation, Scalar, Value } from './record-language.js'

type Node = Exclude<Value, Scalar>
/** A name as authored and as rewritten. */
type Bound = readonly [from: string, to: string]
type Rename = (name: string, role: 'row' | 'value' | 'acc') => string
type Visit = (child: Value, path: SourcePath, bound: readonly Bound[]) => Value

const recordKeys = ['read', 'op', 'fields', 'fromEntries', 'select', 'let', 'view']
/** Whether a node belongs to the record language rather than the game language. */
export const isRecord = (node: unknown): node is Node =>
  !!node &&
  typeof node === 'object' &&
  !('kind' in node) &&
  recordKeys.some((key) => Object.hasOwn(node, key))

/** A record node, or a numeric call, which both languages share. */
export const isNode = (node: unknown): node is Node =>
  isRecord(node) || (!!node && typeof node === 'object' && 'args' in node)

/** Rebuild a node from its children. This is the only place that knows which
 * children see the names a node introduces. Keys are written in one order, so
 * equal nodes have equal text. */
export function mapChildren(node: Node, visit: Visit, rename: Rename = (name) => name): Node {
  const each = (values: Record<string, Value>, at: string, bound: Bound[]) =>
    Object.fromEntries(Object.entries(values).map(([k, v]) => [k, visit(v, [at, k], bound)]))
  if ('read' in node) return { read: node.read }
  if ('args' in node) {
    const args = node.args.map((arg, i) => visit(arg, ['args', i], []))
    if ('op' in node) return { op: node.op, args }
    return { kind: 'call', id: node.id, version: node.version, options: node.options, args }
  }
  if ('fields' in node) return { fields: each(node.fields, 'fields', []) }
  if ('fromEntries' in node) return { fromEntries: visit(node.fromEntries, ['fromEntries'], []) }
  if ('view' in node) return { view: node.view, input: visit(node.input, ['input'], []) }
  if ('let' in node) {
    const name = rename(node.let, 'value')
    return {
      let: name,
      value: visit(node.value, ['value'], []),
      in: visit(node.in, ['in'], [[node.let, name]]),
    }
  }
  const from = visit(node.from, ['from'], [])
  const as = rename(node.as, 'row')
  const row: Bound[] = [[node.as, as]]
  if (node.select === 'order') {
    const order = node.order.map(({ value, direction }, i) => ({
      value: visit(value, ['order', i, 'value'], row),
      direction,
    }))
    return { select: 'order', from, as, order }
  }
  if (node.select !== 'aggregate')
    return { select: node.select, from, as, by: visit(node.by, ['by'], row) }
  const group = node.group && each(node.group, 'group', row)
  const metrics = Object.fromEntries(
    Object.entries(node.metrics).map(([key, metric]) => {
      const at = (part: string) => ['metrics', key, part]
      if (metric.kind === 'count') return [key, { kind: metric.kind }]
      if (metric.kind !== 'fold')
        return [key, { kind: metric.kind, value: visit(metric.value, at('value'), row) }]
      const accumulator = rename(metric.accumulator, 'acc')
      return [
        key,
        {
          kind: metric.kind,
          initial: visit(metric.initial, at('initial'), []),
          accumulator,
          value: visit(metric.value, at('value'), [...row, [metric.accumulator, accumulator]]),
        },
      ]
    }),
  )
  return { select: 'aggregate', from, as, group, metrics }
}

export const rootOf = (path: string) => path.split('.', 1)[0]
export const renameRoot = (path: string, name: string) => name + path.slice(rootOf(path).length)
/** Extend a scope only for the children that see new names. */
export const enter = (scope: ReadonlyMap<string, string>, bound: readonly Bound[]) =>
  bound.length ? new Map([...scope, ...bound]) : scope

/** Names a node reads without introducing them. */
export function freeNames(
  node: Value,
  found = new Set<string>(),
  scope: ReadonlyMap<string, string> = new Map(),
) {
  if (!isNode(node)) return found
  if ('read' in node) {
    const name = rootOf(node.read)
    if (!scope.has(name)) found.add(name)
  } else
    mapChildren(node, (child, _, bound) => {
      freeNames(child, found, enter(scope, bound))
      return child
    })
  return found
}

const arithmetic: Record<string, string> = {
  add: 'add',
  multiply: 'mul',
  divide: 'div',
  min: 'min',
  max: 'max',
  below: 'lt',
  equals: 'eq',
}
/** Turn a game expression or condition into the record node with the same
 * meaning. Record nodes pass through, so results can be combined again. An
 * expression that needs the state of a game is refused. */
export function lower(node: Operand): Value {
  return lowerWithOrigin(node)
}

function lowerWithOrigin(node: Operand, copied?: (from: Node, to: Node) => void): Value {
  if (node === null || typeof node !== 'object' || !('kind' in node)) return node as Value
  const op = (op: string, ...args: Operand[]): Operation => ({ op, args: args.map(lower) })
  switch (node.kind) {
    // An unfilled function parameter. compile refuses one that is left over.
    case 'local':
      return node as unknown as Value
    case 'call': {
      const { kind, id, version, options, args } = node
      const result = {
        kind,
        id,
        version,
        options,
        args: args.map((arg: unknown) => lowerWithOrigin(arg as Operand, copied)),
      }
      copied?.(node as Node, result)
      return result
    }
    case 'above':
      return op('lt', node.right, node.left)
    case 'add':
    case 'multiply':
    case 'divide':
    case 'min':
    case 'max':
    case 'below':
    case 'equals':
      return op(arithmetic[node.kind], node.left, node.right)
    case 'and':
      return op('all', ...node.conditions)
    case 'or':
      return op('any', ...node.conditions)
    case 'not':
      return op('not', node.condition)
    case 'choose':
      return op('choose', node.condition, node.value, node.otherwise)
    case 'gameTick':
      return { read: 'tick' }
    case 'gameTime':
      return op('div', { read: 'tick' }, 1_000_000)
  }
  throw new EngineFault(
    issue('operation.unsupported', {
      phase: 'validation',
      context: { kind: node.kind },
      message: 'An operation cannot read ' + node.kind + '. Pass the value as an input.',
    }),
  )
}

function allNames(node: Value, found = new Set<string>()) {
  if (node === null || typeof node !== 'object') return found
  if ('read' in node) found.add(rootOf(node.read))
  else if (isNode(node))
    mapChildren(
      node,
      (child) => {
        allNames(child, found)
        return child
      },
      (name) => {
        found.add(name)
        return name
      },
    )
  return found
}

/** Replace unfilled parameters and rename free names. A name that the body
 * introduces never captures the same name coming from outside. Rename the
 * inner one. */
export function fill(
  body: Value,
  value: (id: string, depth: number) => Operand | undefined,
  outside: ReadonlySet<string> = new Set(),
  names: ReadonlyMap<string, string> = new Map(),
  copied?: (from: Node, to: Node) => void,
): Value {
  const taken = new Set([...outside, ...names.values()])
  let used: Set<string> | undefined
  const rename = (name: string) => {
    if (!taken.has(name)) return name
    used ??= allNames(body)
    let index = 1
    while (taken.has(name + '_' + index) || used.has(name + '_' + index)) index++
    return name + '_' + index
  }
  function walk(node: Value, scope: ReadonlyMap<string, string>, depth: number): Value {
    if (node === null || typeof node !== 'object') return node
    if ('kind' in node && (node.kind as string) === 'local') {
      const replacement = value((node as unknown as { id: string }).id, depth)
      return replacement === undefined ? node : lowerWithOrigin(replacement, copied)
    }
    if ('read' in node) {
      const name = scope.get(rootOf(node.read))
      if (name === undefined) return node
      const result = { read: renameRoot(node.read, name) }
      copied?.(node, result)
      return result
    }
    const result = mapChildren(
      node,
      (child, _, bound) =>
        walk(child, enter(scope, bound), depth + Number('select' in node && bound.length > 0)),
      rename,
    )
    copied?.(node, result)
    return result
  }
  return walk(body, names, 0)
}
