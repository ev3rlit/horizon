import { asIssue, EngineFault, issue, type SourcePath } from '../result.js'
import { bindCall, type Algebra, type Primitive } from './algebra-core.js'
import { synchronous } from './command-boundary.js'
import { inRow, locate } from './trace.js'
import type { Value, Effect, Program, Scalar } from './record-language.js'
import type { Processor, ProcessorDependencies } from './processor.js'
import type { Call } from './schema.js'
import type { RecordChanges } from './record-changes.js'
import {
  aggregatePlan,
  convertQuantity,
  ordered,
  stats,
  type AggregateStats,
} from './aggregation-plan.js'

type Row = Record<string, unknown>
export type Getter = <T>(key: Processor<T>) => T
export interface Port {
  kind: 'query' | 'command'
  arity: number
  dependencies: Partial<ProcessorDependencies>
  open(get: Getter): (...args: unknown[]) => unknown
}
export type Ports = Record<string, Port>
/** Declare a host function that record programs can invoke, with what it reads, writes and
 * emits. */
export function port<T extends unknown[]>(
  kind: Port['kind'],
  dependencies: Partial<ProcessorDependencies>,
  arity: T['length'],
  open: (get: Getter) => (...args: T) => unknown,
): Port {
  if (kind === 'query' && (dependencies.writes?.length || dependencies.emits?.length))
    throw Error('Impure query')
  return { kind, dependencies, arity, open: (get) => open(get) as (...args: unknown[]) => unknown }
}
function number(x: unknown) {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw Error('Expected finite number')
  return x
}
function list(x: unknown): unknown[] {
  if (!Array.isArray(x)) throw Error('Expected collection')
  return x
}
function field(x: unknown, k: unknown) {
  if (typeof k !== 'string' && typeof k !== 'number') throw Error('Invalid key')
  return x && typeof x === 'object' && Object.hasOwn(x, k) ? Reflect.get(x, k) : undefined
}
// One range cannot allocate more rows than an input may contain.
const maxRange = 4_000_000
function checkRange(size: number) {
  if (size > maxRange) throw Error('Range is too long')
}
const binary = (fn: (a: number, b: number) => number | boolean) => (x: unknown, y: unknown) =>
  fn(number(x), number(y))
const operations: Record<string, (...args: unknown[]) => unknown> = {
  get: field,
  convertQuantity,
  lookup: (x, k) => {
    const value = field(x, k)
    if (value === undefined) throw Error('Missing field or key ' + String(k))
    return value
  },
  first: (x) => list(x)[0] ?? null,
  limit: (x, n) => {
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw Error('Invalid limit')
    return list(x).slice(0, n)
  },
  range: (from, to) => {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) throw Error('Expected integer bounds')
    const start = from as number,
      size = Math.max(0, (to as number) - start)
    checkRange(size)
    return Array.from({ length: size }, (_, i) => start + i)
  },
  eq: (x, y) => x === y,
  not: (x) => !x,
  length: (x) => list(x).length,
  add: binary((a, b) => a + b),
  sub: binary((a, b) => a - b),
  mul: binary((a, b) => a * b),
  div: binary((a, b) => a / b),
  mod: binary((a, b) => a % b),
  min: binary(Math.min),
  max: binary(Math.max),
  lt: binary((a, b) => a < b),
  lte: binary((a, b) => a <= b),
  floor: (x) => Math.floor(number(x)),
  round: (x) => Math.round(number(x)),
  hypot: binary(Math.hypot),
  concat: (a, b) => String(a) + String(b),
}
/** Internal numeric bindings for pure compiler specializations with an already linked
 * argument list. No runtime lookup by an authored name, and no port or state access. */
export const recordNumbers = Object.freeze({
  add: operations.add,
  sub: operations.sub,
  mul: operations.mul,
  div: operations.div,
  mod: operations.mod,
  min: operations.min,
  max: operations.max,
  round: operations.round,
})
export type Frame = {
  tracking?: RecordChanges
  stats: AggregateStats
  state: Row
  input: unknown
  tick: number
  seed: number
  locals: unknown[]
  calls: ((...args: unknown[]) => unknown)[]
  shared?: Map<string, { input: unknown; value: unknown }>
  emit: (name: string, data: unknown) => void
}
export type Eval = (f: Frame) => unknown
type Scope = Map<string, number>
const named = <T>(table: Record<string, T>, key: string): T => {
  if (!Object.hasOwn(table, key)) throw Error('Unknown name ' + key)
  return table[key]
}

export type Sequence = { consumer: Value } & (
  | { kind: 'chunk'; size: number }
  | { kind: 'zip' }
  | { kind: 'partition'; tagged: Extract<Value, { select: string }>; predicate: Value }
  | { kind: 'intersection' | 'difference'; left: Value; right: Value }
)

export type RecordOptions = {
  /** Exact bound expression verified by the operation compiler. */
  sequence?: Sequence & { visit?: (stage: string) => void }
  /** A verified, total pipeline ending at this exact consumer. */
  prefix?: { consumer: Value; source: Value; count: number; visit?: (stage: string) => void }
  /** Combine pure row steps with the aggregate that consumes them. */
  fuse?: boolean
  /** Evaluate expressions of literals once, while compiling. */
  fold?: boolean
  /** Evaluate each view at most once per input during one read. */
  share?: boolean
  /** Numeric operations that call nodes may use. */
  algebra: Algebra
  /** Observe successful bindings on the original query only, before optimizing. */
  linked?: (node: Exclude<Value, Scalar>, implementation?: Primitive['operation'] | Port) => void
  /** Authored location of each node. Given this map, errors name the
   * innermost expression and the rows that led to it. */
  origins?: ReadonlyMap<object, SourcePath>
  /** Known columns of an input collection, by its read path. */
  columns?: (path: string) => readonly string[] | undefined
}

// Compile paths, lexical scopes and external references once per plan. Nested
// queries borrow the caller's frame but have disjoint local slots. A view
// cannot capture command locals or contain writes.
export function compileRecords(
  id: string,
  initial: Row,
  program: Program,
  ports: Ports,
  options: RecordOptions,
) {
  const reads = new Set<string>(),
    writes = new Set<string>(),
    emits = new Set<string>()
  const links: Port[] = []
  const views = new Map<string, Eval>(),
    visiting = new Set<string>()
  let slots = 0
  let fused = 0,
    folded = 0
  const { origins, algebra, linked } = options
  const literals = new WeakMap<Eval, { value: unknown }>()
  const literal = (value: unknown): Eval => {
    const read = () => value
    literals.set(read, { value })
    return read
  }
  // Only an operation of this table is folded. A port or a call belongs to
  // the host, and a failure stays where it would have happened.
  function fold(read: Eval, args: Eval[]): Eval {
    if (!options.fold || !args.every((arg) => literals.has(arg))) return read
    try {
      const value = read(undefined as never)
      folded++
      return literal(value)
    } catch {
      return read
    }
  }
  const paths = new Set<string>()
  const shapes = new Map<number, Set<string>>()
  // The shape of an arbitrary port is dynamic. Projections and grouped
  // rows have known columns even when the current collection is empty.
  function rowSlot(scope: Scope, node: Extract<Value, { select: string }>) {
    const slot = local(scope, node.as)
    let from = node.from
    while (from && typeof from === 'object') {
      if ('op' in from && from.op === 'limit') from = from.args[0]
      else if (
        'select' in from &&
        (from.select === 'filter' || from.select === 'order' || from.select === 'sort')
      )
        from = from.from
      else break
    }
    if (from && typeof from === 'object' && 'select' in from) {
      if (from.select === 'aggregate' && from.group)
        shapes.set(slot, new Set([...Object.keys(from.group), ...Object.keys(from.metrics)]))
      if (from.select === 'map' && from.by && typeof from.by === 'object' && 'fields' in from.by)
        shapes.set(slot, new Set(Object.keys(from.by.fields)))
    }
    if (from && typeof from === 'object' && 'read' in from) {
      const columns = options.columns?.(from.read)
      if (columns) shapes.set(slot, new Set(columns))
    }
    return slot
  }
  function lookupPath(node: Value, scope: Scope) {
    const keys: string[] = []
    while (node && typeof node === 'object' && 'op' in node && node.op === 'lookup') {
      const key = node.args[1]
      keys.unshift(typeof key === 'string' ? key : '*')
      node = node.args[0]
    }
    if (!node || typeof node !== 'object' || !('read' in node)) return
    const path = [node.read, ...keys]
    paths.add(path.join('.'))
    const slot = scope.get(node.read)
    const columns = slot === undefined ? undefined : shapes.get(slot)
    if (columns && keys[0] !== '*' && !columns.has(keys[0]))
      throw new EngineFault(
        issue('records.field', {
          phase: 'compile',
          path,
          message: 'Unknown projected field ' + keys[0],
        }),
      )
  }
  function local(scope: Scope, name: string) {
    if (['state', 'input', 'data', 'tick', 'seed'].includes(name) || scope.has(name))
      throw Error('Duplicate binding ' + name)
    const slot = slots++
    scope.set(name, slot)
    return slot
  }
  function column(key: string, write = false, table = false) {
    if (!Object.hasOwn(initial, key) || (table && !Array.isArray(initial[key])))
      throw Error('Unknown column ' + key)
    const dependencies = write ? writes : reads
    dependencies.add(id + '.' + key)
  }
  function external(name: string, kind: Port['kind'], args: Eval[]): Eval {
    const p = named(ports, name)
    if (p.kind !== kind || p.arity !== args.length) throw Error('Invalid ' + kind + ' ' + name)
    for (const n of p.dependencies.reads ?? []) reads.add(n)
    for (const n of p.dependencies.writes ?? []) writes.add(n)
    for (const n of p.dependencies.emits ?? []) emits.add(n)
    if (!links.includes(p)) links.push(p)
    const index = links.indexOf(p)
    return (f) => f.calls[index](...args.map((arg) => arg(f)))
  }
  // A frame lives for one read, so nothing outlives the inputs it saw.
  const share =
    (key: string, body: Eval): Eval =>
    (f) => {
      const known = f.shared?.get(key)
      if (known && known.input === f.input) return known.value
      const value = body(f)
      f.shared ??= new Map()
      f.shared.set(key, { input: f.input, value })
      return value
    }
  function compileView(key: string): Eval {
    if (visiting.has(key)) throw Error('Recursive view ' + key)
    const found = views.get(key)
    if (found) return found
    visiting.add(key)
    const body = expr(named(program.views, key), new Map())
    const read = options.share ? share(key, body) : body
    views.set(key, read)
    visiting.delete(key)
    return read
  }
  function fields(entries: Record<string, Value>, scope: Scope): (f: Frame) => Row {
    const pairs = Object.entries(entries).map(([k, v]) => [k, expr(v, scope)] as const)
    return (f) => {
      const out: Row = {}
      for (const [key, read] of pairs) out[key] = read(f)
      return out
    }
  }
  // Fuse a pure projection or filter with its consumer. Keep ordering and
  // materialization for operations such as sort, limit and named views.
  // Only an explicit true requests cancellation, including through nested lists.
  type Stream = (frame: Frame, visit: (row: unknown) => boolean | void) => void
  function stream(node: Value, scope: Scope): Stream {
    if (
      options.fuse !== false &&
      node &&
      typeof node === 'object' &&
      'select' in node &&
      (node.select === 'filter' || node.select === 'map' || node.select === 'flatMap')
    ) {
      const source = stream(node.from, scope)
      const inner = new Map(scope),
        slot = rowSlot(inner, node),
        by = expr(node.by, inner)
      fused++
      return (f, visit) =>
        source(f, (row) => {
          f.locals[slot] = row
          options.prefix?.visit?.(node.select)
          const value = by(f)
          if (node.select === 'map') return visit(value)
          else if (node.select === 'flatMap') {
            for (const item of list(value)) if (visit(item) === true) return true
          } else if (value) return visit(row)
        })
    }
    const read = expr(node, scope)
    return (f, visit) => {
      for (const row of list(read(f))) if (visit(row) === true) return
    }
  }
  function expr(node: Value, scope: Scope): Eval {
    if (node === null || typeof node !== 'object') return literal(node)
    const path = origins?.get(node)
    if (!path) return build(node, scope)
    let read: Eval
    try {
      read = build(node, scope)
    } catch (error) {
      throw locate(error, path, 'compile')
    }
    return (f) => {
      try {
        return read(f)
      } catch (error) {
        throw locate(error, path, 'runtime')
      }
    }
  }
  function build(node: Exclude<Value, Scalar>, scope: Scope): Eval {
    if (linked && !('args' in node)) linked(node)
    const sequence = options.sequence
    if (sequence && node === sequence.consumer) {
      if (sequence.kind === 'partition') {
        const inner = new Map(scope)
        const slot = rowSlot(inner, sequence.tagged)
        const source = expr(sequence.tagged.from, scope)
        const test = expr(sequence.predicate, inner)
        return (f) => {
          const passed: unknown[] = [],
            failed: unknown[] = []
          for (const item of list(source(f))) {
            f.locals[slot] = item
            sequence.visit?.('partition')
            const pass = test(f)
            // The expanded facet looks up both fields. Replay it to locate
            // missing values in the original branch and row order.
            if (pass === undefined || item === undefined) throw Error('Missing partition field')
            const target = pass ? passed : failed
            target.push(item)
          }
          return { passed, failed }
        }
      }
      if (sequence.kind === 'intersection' || sequence.kind === 'difference') {
        const left = expr(sequence.left, scope),
          right = expr(sequence.right, scope)
        return (f) => {
          const rows = list(left(f)),
            keys = new Set(list(right(f)))
          return rows.filter((row) => keys.has(row) === (sequence.kind === 'intersection'))
        }
      }
      if ('let' in node && sequence.kind === 'zip') {
        const source = expr(node.value, scope)
        return (f) => {
          const [a, b] = list(source(f)),
            left = list(a),
            right = list(b)
          const size = Math.min(left.length, right.length)
          checkRange(size)
          const pairs: unknown[][] = []
          for (let i = 0; i < size; i++)
            pairs.push([operations.lookup(left, i), operations.lookup(right, i)])
          return pairs
        }
      }
      if ('let' in node && sequence.kind === 'chunk') {
        const source = expr(node.value, scope),
          size = sequence.size
        return (f) => {
          const rows = list(source(f))
          checkRange(Math.ceil(rows.length / size))
          checkRange(Math.min(size, rows.length))
          const groups: unknown[][] = []
          for (let i = 0; i < rows.length; i += size) {
            const group = rows.slice(i, i + size)
            if (group.includes(undefined)) throw Error('Missing item')
            groups.push(group)
          }
          return groups
        }
      }
    }
    const prefix = options.prefix
    if (prefix && node === prefix.consumer) {
      const source = stream(prefix.source, scope)
      if ('select' in node && node.select === 'some') {
        const inner = new Map(scope),
          slot = rowSlot(inner, node),
          test = expr(node.by, inner)
        return (f) => {
          let found = false
          source(f, (row) => {
            prefix.visit?.('some')
            f.locals[slot] = row
            found = Boolean(test(f))
            return found
          })
          return found
        }
      }
      if ('op' in node && node.op === 'first' && node.args.length === 1)
        return (f) => {
          let first: unknown = null
          source(f, (row) => {
            first = row ?? null
            return true
          })
          return first
        }
      if ('op' in node && node.op === 'limit' && node.args.length === 2)
        return (f) => {
          const result: unknown[] = []
          if (prefix.count) source(f, (row) => result.push(row) === prefix.count)
          return result
        }
    }
    if ('read' in node) {
      paths.add(node.read)
      const [root, ...path] = node.read.split('.')
      let read: Eval
      if (root === 'state') {
        if (!path.length) throw Error('Expected state column')
        column(path[0])
        read = (f) => f.state
      } else if (root === 'data') {
        named(program.data, path[0])
        read = () => program.data
      } else if (root === 'tick' || root === 'seed' || root === 'input') read = (f) => f[root]
      else {
        const slot = scope.get(root)
        if (slot === undefined) throw Error('Unknown binding ' + root)
        read = (f) => f.locals[slot]
      }
      if (!path.length) return read
      return (f) => {
        let v = read(f)
        for (const k of path) v = field(v, k)
        return v
      }
    }
    if ('fields' in node) return fields(node.fields, scope)
    if ('view' in node) {
      const query = compileView(node.view),
        input = expr(node.input, scope)
      return (f) => {
        const previous = f.input
        f.input = input(f)
        try {
          return query(f)
        } finally {
          f.input = previous
        }
      }
    }
    if ('fromEntries' in node) {
      const entries = expr(node.fromEntries, scope)
      return (f) => {
        const source = list(entries(f))
        const result: Row = Object.create(null)
        for (const [index, entry] of source.entries()) {
          const key = field(entry, 'key')
          const value = field(entry, 'value')
          if (typeof key !== 'string' || key === '__proto__' || value === undefined) {
            const column = typeof key !== 'string' || key === '__proto__' ? 'key' : 'value'
            throw new EngineFault(
              issue('records.entry', {
                phase: 'runtime',
                path: [index, column],
                context: { rows: [index], column },
                message:
                  column === 'key'
                    ? 'Expected a string key other than __proto__'
                    : 'Missing entry value',
              }),
            )
          }
          result[key] = value
        }
        return result
      }
    }
    if ('let' in node) {
      const inner = new Map(scope),
        slot = local(inner, node.let),
        value = expr(node.value, scope),
        body = expr(node.in, inner)
      return (f) => {
        f.locals[slot] = value(f)
        return body(f)
      }
    }
    if ('group' in node) {
      const source = stream(node.from, scope)
      const inner = new Map(scope),
        slot = rowSlot(inner, node)
      return aggregatePlan(
        node,
        source,
        slot,
        Object.entries(node.group ?? {}).map(([name, v]) => [name, expr(v, inner)]),
        Object.entries(node.metrics).map(([name, m]) => {
          const kind = m.kind
          if (m.kind === 'count') return { name, kind }
          if (m.kind !== 'fold') return { name, kind, read: expr(m.value, inner) }
          const nested = new Map(inner),
            acc = local(nested, m.accumulator)
          return { name, kind, acc, initial: expr(m.initial, scope), read: expr(m.value, nested) }
        }),
      )
    }
    if ('order' in node) {
      const inner = new Map(scope),
        slot = rowSlot(inner, node),
        source = expr(node.from, scope)
      const keys = node.order.map((k) => expr(k.value, inner))
      return (f) => ordered(list(source(f)), f, slot, node.order, keys)
    }
    if ('select' in node) {
      const inner = new Map(scope),
        slot = rowSlot(inner, node),
        source = expr(node.from, scope),
        by = expr(node.by, inner)
      return (f) => {
        const rows = list(source(f))
        const read = (row: unknown) => {
          f.locals[slot] = row
          return by(f)
        }
        const test = origins
          ? (row: unknown, index: number) => {
              try {
                return read(row)
              } catch (error) {
                throw inRow(error, index)
              }
            }
          : read
        switch (node.select) {
          case 'some':
            return rows.some(test)
          case 'find':
            return rows.find(test)
          case 'filter':
            return rows.filter(test)
          case 'map':
            return rows.map(test)
          case 'flatMap':
            return rows.flatMap((row, index) => list(test(row, index)))
          case 'sort':
            return rows
              .map((row, index) => ({ row, key: number(test(row, index)) }))
              .sort((a, b) => a.key - b.key)
              .map((v) => v.row)
        }
      }
    }
    const args = node.args.map((arg) => expr(arg, scope))
    if ('kind' in node) {
      const { run, operation } = bindCall(algebra, node as Call, [])
      linked?.(node, operation)
      return (f) => run(args.map((arg) => number(arg(f))))
    }
    if (
      node.op !== 'array' &&
      node.op !== 'all' &&
      node.op !== 'any' &&
      node.op !== 'choose' &&
      !Object.hasOwn(operations, node.op)
    ) {
      const read = external(node.op, 'query', args)
      linked?.(node, ports[node.op])
      return read
    }
    linked?.(node)
    if (node.op === 'lookup') lookupPath(node, scope)
    if (node.op === 'array') return fold((f) => args.map((a) => a(f)), args)
    if (node.op === 'all') return (f) => args.every((arg) => arg(f))
    if (node.op === 'any') return (f) => args.some((arg) => arg(f))
    if (node.op === 'choose') {
      if (args.length !== 3) throw Error('Expected three branches')
      const condition = options.fold && literals.get(args[0])
      if (condition) {
        folded++
        return condition.value ? args[1] : args[2]
      }
      return (f) => (args[0](f) ? args[1](f) : args[2](f))
    }
    const fn = operations[node.op]
    if (fn.length !== args.length) throw Error('Invalid arity ' + node.op)
    if (
      !['get', 'eq', 'not', 'concat', 'length', 'lookup', 'limit', 'first', 'convertQuantity'].includes(
        node.op,
      )
    ) {
      for (const input of node.args) {
        if (input === null || typeof input !== 'object') number(input)
      }
    }
    return fold((f) => {
      const v = args.length === 1 ? fn(args[0](f)) : fn(args[0](f), args[1](f))
      return typeof v === 'number' ? number(v) : v
    }, args)
  }
  const replaced = new Set<string>()
  function block(nodes: Effect[], outer: Scope = new Map()): Eval {
    const scope = new Map(outer)
    const steps = nodes.map((node): Eval => {
      if ('stage' in node) {
        const body = block(node.do, scope)
        return (f) => {
          try {
            return body(f)
          } catch (error) {
            const cause = asIssue(error)
            throw new EngineFault(
              issue('records.stage', {
                path: [node.stage, ...cause.path],
                context: { processor: id, tick: f.tick },
                cause,
              }),
            )
          }
        }
      }
      if ('when' in node) {
        const condition = expr(node.when, scope),
          yes = block(node.then, scope),
          no = block(node.otherwise, scope)
        return (f) => (condition(f) ? yes(f) : no(f))
      }
      if ('each' in node) {
        const inner = new Map(scope),
          slot = local(inner, node.as),
          source = expr(node.each, scope),
          body = block(node.do, inner)
        return (f) => {
          for (const row of list(source(f)).slice()) {
            f.locals[slot] = row
            body(f)
          }
        }
      }
      if ('bind' in node || 'invoke' in node) {
        const value =
          'bind' in node
            ? expr(node.value, scope)
            : external(
                node.invoke,
                'command',
                node.args.map((arg) => expr(arg, scope)),
              )
        const name = 'bind' in node ? node.bind : node.as
        if (!name) return value
        const slot = local(scope, name)
        return (f) => {
          f.locals[slot] = value(f)
        }
      }
      if ('emit' in node) {
        emits.add(node.emit)
        const value = expr(node.value, scope)
        return (f) => f.emit(node.emit, value(f))
      }
      if ('set' in node) {
        column(node.set, true)
        replaced.add(node.set)
        const value = expr(node.value, scope)
        return (f) => {
          f.state[node.set] = value(f)
        }
      }
      const key = 'insert' in node ? node.insert : 'remove' in node ? node.remove : node.table
      column(key, true, true)
      column(key)
      const row = expr(node.row, scope)
      if ('insert' in node)
        return (f) => {
          const table = f.tracking?.get(key),
            item = row(f)
          if (table) f.tracking!.record(table, item, undefined)
          list(f.state[key]).push(item)
        }
      const patch = 'patch' in node ? fields(node.patch, scope) : undefined
      return (f) => {
        const rows = list(f.state[key]),
          item = row(f),
          table = f.tracking?.get(key)
        if (patch) {
          if (!(table ? table.members.has(item) : rows.includes(item)))
            throw Error('Detached row in ' + key)
          const value = patch(f)
          if (table) f.tracking!.record(table, item, value)
          Object.assign(item as object, value)
        } else {
          const index = rows.indexOf(item)
          if (index < 0) throw Error('Detached row in ' + key)
          if (table) f.tracking!.record(table, item, undefined, index)
          rows.splice(index, 1)
        }
      }
    })
    return (f) => {
      for (const step of steps) step(f)
    }
  }
  for (const key of Object.keys(program.views)) compileView(key)
  const commands = new Map(Object.entries(program.commands).map(([k, v]) => [k, block(v)]))
  const guards = new Map<string, Eval>()
  for (const [key, guard] of Object.entries(program.guards ?? {})) {
    if (!commands.has(key)) throw Error('Missing guarded command ' + key)
    guards.set(key, expr(guard, new Map()))
  }
  const clock = program.clock
  const active = expr(clock?.active ?? false, new Map()),
    before = block(clock?.before ?? []),
    after = block(clock?.after ?? [])
  // Initialization is already complete when the host first attaches a source.
  const replaceable = new Set(replaced)
  const init = block(program.initialize ?? []),
    valid = expr(program.invariant ?? true, new Map())
  return {
    replaceable,
    analysis: { paths: [...paths], fused, ...(options.fold && { folded }) },
    dependencies: { reads: [...reads], writes: [...writes], emits: [...emits] },
    open(get: Getter, state: Row, seed: number, emit: Frame['emit'], tracking?: RecordChanges) {
      const calls = links.map((p) => synchronous(p.open(get)))
      const counters = stats()
      const frame = (tick: number, input?: unknown): Frame => ({
        tracking,
        stats: counters,
        tick,
        input,
        seed,
        state,
        calls,
        emit,
        locals: [],
      })
      return {
        statistics: () => ({ ...counters }),
        initialize(tick: number, fresh: boolean) {
          const f = frame(tick)
          if (fresh) init(f)
          if (!valid(f)) throw Error('Invalid records ' + id)
        },
        read(key: string, tick: number, input?: unknown) {
          const view = views.get(key)
          if (!view) throw Error('Missing view ' + key)
          return view(frame(tick, input))
        },
        command(key: string, tick: number, input?: unknown) {
          const run = commands.get(key)
          if (!run) throw Error('Missing command ' + key)
          const f = frame(tick, input)
          const guard = guards.get(key)
          if (guard && !guard(f)) return false
          run(f)
          return true
        },
        active: (tick: number) => !!active(frame(tick)),
        before: (tick: number) => before(frame(tick)),
        after: (tick: number) => after(frame(tick)),
      }
    },
  }
}
