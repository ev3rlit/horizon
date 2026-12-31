import { checkTree } from '../declarations.js'
import { id } from '../identifier.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { op, type Scalar, type Value } from './record-language.js'
import { fill, freeNames, isNode, mapChildren } from './record-tree.js'

const ownerIndex = new Map([
  ['componentRead', 0],
  ['attribute', 0],
  ['attributeBase', 0],
  ['metricView', 2],
])
const bindingOps = new Set([
  ...ownerIndex.keys(),
  'queryRows',
  'measurement',
  'metricName',
  'metricCall',
  'metricChecked',
  'metricSource',
  'metricOutput',
  'metricSubject',
])

function needsBinding(node: Value): boolean {
  if (!isNode(node)) return false
  if ('op' in node && bindingOps.has(node.op)) return true
  let found = false
  mapChildren(node, (child) => {
    found ||= needsBinding(child)
    return child
  })
  return found
}

// Move a caller expression through new row binders. A subject already bound
// by a selection *inside* the argument stays relative to that selection.
type Copy = (from: object, to: object) => void
function capture(node: Value, distance: number, copied: Copy, depth = 0): Value {
  if (!distance || !isNode(node)) return node
  const owner = 'op' in node ? ownerIndex.get(node.op) : undefined
  const result = mapChildren(node, (child, path, bound) => {
    if (owner !== undefined && path[1] === owner) {
      if (child === '$subject' && !depth) return op('metricSubject', distance)
      if (isNode(child) && 'op' in child && child.op === 'metricSubject') {
        const [offset] = child.args
        if (
          child.args.length === 1 &&
          typeof offset === 'number' &&
          Number.isSafeInteger(offset) &&
          offset >= depth
        )
          return op('metricSubject', offset + distance)
      }
    }
    return capture(child, distance, copied, depth + Number('select' in node && bound.length > 0))
  })
  copied(node, result)
  return result
}

function badCall(path: SourcePath): never {
  throw new EngineFault(issue('function.arguments', { phase: 'compile', path }))
}

type Expansion = {
  /** The editor can keep a literal argument as a distinct, editable slot. */
  bind?: (name: string, value: Scalar, path: SourcePath) => Value
  stripNames?: boolean
  /** Keep dormant game reads for link checks, without evaluating them. */
  checkUnused?: boolean
  /** Retain the authored location when a source moves into a function body. */
  origins?: WeakMap<object, SourcePath>
}

/** Restore simultaneous application after JSON round trips. Inner calls
 * expand first, so their parameters never alias an enclosing function's. */
export function expandCalls(value: Value, options: Expansion = {}): Value {
  function copied(from: object, to: object) {
    const origin = options.origins?.get(from)
    if (origin) options.origins!.set(to, origin)
  }
  function walk(node: Value, path: SourcePath): Value {
    if (!isNode(node)) return node
    if ('op' in node && node.op === 'metricName') {
      const [key, program, subject, version] = node.args
      if (
        node.args.length !== 5 ||
        typeof key !== 'string' ||
        !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ||
        (program !== null && !id.safeParse(program).success) ||
        (subject !== null && !id.safeParse(subject).success) ||
        typeof version !== 'number' ||
        !Number.isSafeInteger(version) ||
        version < 1
      )
        badCall(path)
      if (options.stripNames) return walk(node.args[4], [...path, 'args', 4])
    }
    if (!('op' in node) || node.op !== 'metricCall') {
      const result = mapChildren(node, (child, at) => walk(child, [...path, ...at]))
      options.origins?.set(result, path)
      return result
    }

    const [names, bound, body, ...actual] = node.args
    if (
      !isNode(names) ||
      !('op' in names) ||
      names.op !== 'array' ||
      names.args.length !== actual.length ||
      node.args.length < 3 ||
      new Set(names.args).size !== actual.length ||
      typeof bound !== 'number' ||
      !Number.isSafeInteger(bound) ||
      bound < 0 ||
      bound > actual.length
    )
      badCall(path)
    const scope = new Map<string, Value>()
    const outside = new Set<string>()
    names.args.forEach((name, index) => {
      if (typeof name !== 'string' || !id.safeParse(name).success)
        badCall([...path, 'args', 0, 'args', index])
      const at = [...path, 'args', index + 3]
      const arg = actual[index]
      const replacement =
        index < bound && options.bind && !isNode(arg) ? options.bind(name, arg, at) : walk(arg, at)
      scope.set(name, replacement)
      freeNames(replacement, outside)
    })
    function locals(item: Value): Value {
      if (!isNode(item)) return item
      if ('op' in item && item.op === 'metricParam') {
        const [name] = item.args
        if (item.args.length !== 1 || typeof name !== 'string' || !scope.has(name)) badCall(path)
        return { kind: 'local', id: name } as unknown as Value
      }
      const result = mapChildren(item, locals)
      copied(item, result)
      return result
    }
    const template = locals(walk(body, [...path, 'args', 2]))
    // Repeated parameter uses at the same depth share a captured argument.
    // This bounds allocation before the expanded tree's size check.
    const captured = new Map<string, Value>()
    const unused = options.checkUnused ? new Map(scope) : undefined
    const result = fill(
      template,
      (name, depth) => {
        unused?.delete(name)
        const key = name + '.' + depth
        if (!captured.has(key)) captured.set(key, capture(scope.get(name)!, depth, copied))
        return captured.get(key)
      },
      outside,
      undefined,
      copied,
    )
    // Expansion can multiply a small serialized declaration many times.
    const checks = unused && [...unused.values()].filter(needsBinding)
    const expanded = checks?.length ? op('metricChecked', result, ...checks) : result
    checkTree(expanded)
    return expanded
  }
  return walk(value, [])
}
