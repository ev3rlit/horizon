import { z } from 'zod'
import { lookup } from '../composition/aggregation.js'
import { read, letIn, select, type Value, type Operation } from '../composition/record-language.js'
import { linkQuery } from '../composition/record-query.js'
import { kernels } from '../operation/kernels.js'
import type { Document } from '../operation/normal.js'
import { checkTree } from '../declarations.js'
import {
  math,
  geometry,
  transform,
  logic,
  compare,
  vector,
  list,
  fields,
  collection,
  compile,
  execute,
} from '../operation/index.js'
import { EngineFault, issue, type SourcePath, type ErrorContext, type Result } from '../result.js'
import { conversion } from '../units/catalog.js'
import type { ProjectSource } from './project-source.js'

const units = ['mm', 'm', 'in', 'rad', 'deg'] as const
type Unit = (typeof units)[number]
type Item = {
  value: Value
  kind: 'number' | 'string' | 'boolean' | 'record' | 'list' | 'vector' | 'geometry' | 'transform'
  unit?: Unit
  record?: Record<string, Item>
  item?: Item
  count?: number
  min?: number
  max?: number
}
type Env = {
  file: string
  base: SourcePath
  args?: Map<string, Item>
  locals: Map<string, Item>
  definitions: Record<string, unknown>
  bound: Map<string, Item>
  bindings: [string, Value][]
  pending: Set<string>
  callers: { file: string; path: SourcePath }[]
}
const number = (value: Value, unit?: Unit): Item => ({ kind: 'number', value, unit })
const bool = (value: Value): Item => ({ kind: 'boolean', value })
const symbol = /^(?!(?:input|tick|seed|result|constructor|prototype)$)[A-Za-z][A-Za-z0-9_]{0,63}$/
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)
const checked = <T>(r: Result<T>): T => {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
const unary = {
  'math.floor': math.floor,
  'math.round': math.round,
  'math.ceil': math.ceil,
  'math.negate': math.negate,
  'math.absolute': math.absolute,
  'math.fract': math.fract,
}
const plain = { 'math.squareRoot': math.squareRoot, 'math.log': math.log, 'math.exp': math.exp }
const binary = {
  'math.add': math.add,
  'math.subtract': math.subtract,
  'math.minimum': math.minimum,
  'math.maximum': math.maximum,
  'math.remainder': math.remainder,
  'math.magnitude': math.magnitude,
}
const predicates = {
  'compare.above': compare.above,
  'compare.below': compare.below,
  'compare.atLeast': compare.atLeast,
  'compare.atMost': compare.atMost,
}
const trig = { 'math.sin': math.sin, 'math.cos': math.cos, 'math.tan': math.tan }
const inverse = { 'math.asin': math.asin, 'math.acos': math.acos, 'math.atan': math.atan }
function signature(item: Item): unknown {
  if (item.record)
    return {
      record: Object.fromEntries(
        Object.keys(item.record)
          .sort()
          .map((k) => [k, signature(item.record![k])]),
      ),
    }
  if (item.kind === 'vector') return { vector: [item.count, signature(item.item!)] }
  if (item.kind === 'list') return { list: item.item ? signature(item.item) : null }
  if (item.unit) return (item.unit === 'deg' || item.unit === 'rad' ? 'angle.' : 'length.') + item.unit
  return item.kind
}
function matches(item: Item, expected: unknown): boolean {
  if (expected === 'integer') return item.kind === 'number' && !item.unit
  if (record(expected)) {
    if ('record' in expected && record(expected.record) && item.record) {
      const map = expected.record
      return (
        Object.keys(map).length === Object.keys(item.record).length &&
        Object.keys(map).every((k) => Object.hasOwn(item.record!, k) && matches(item.record![k], map[k]))
      )
    }
    if (
      'list' in expected &&
      item.kind === 'list' &&
      typeof expected.max === 'number' &&
      Number.isSafeInteger(expected.max) &&
      expected.max >= 0
    )
      return (
        (item.count ?? Infinity) <= expected.max && (!item.item || matches(item.item, expected.list))
      )
    if (Array.isArray(expected.vector) && item.kind === 'vector' && expected.vector.length === 2)
      return expected.vector[0] === item.count && matches(item.item!, expected.vector[1])
    return false
  }
  return signature(item) === expected
}

export type LinkedFormula = {
  inputs: string[]
  unit?: string
  type: unknown
  accepts(expected: unknown): boolean
  read: (values: Record<string, number>, slots?: Record<string, unknown>) => any
  document: Document
}
export type FormulaScope = {
  file?: string
  args?: Record<string, LinkedFormula>
  locals?: Record<string, LinkedFormula | 'u' | 'v'>
  preview?: boolean
}
const linkedTypes = new WeakMap<LinkedFormula, Item>()
/** Link strictly typed lexical arguments and local names to the operation language.
 * Only the engine's public constructors below are callable. Files cannot provide kernels. */
export function linkFormula(
  source: ProjectSource,
  expression: unknown,
  path: SourcePath,
  locals: Record<string, unknown> = {},
  context: FormulaScope = {},
): LinkedFormula {
  const { root, entry, limits } = source
  const schemas: Record<string, z.ZodType> = {}
  const stack: string[] = []
  const moduleScope = context.file !== undefined && context.file !== entry
  const runtimeSlots = new Map<string, string>()
  const dependencies = new Set<string>()
  const declarationFile = context.file ?? entry
  let nodes = 0,
    serial = 0,
    rows = 0
  const initial: Env = {
    file: declarationFile,
    base: path[0] === 'functions' ? path.slice(0, 2) : [],
    args: moduleScope || context.args ? new Map() : undefined,
    locals: new Map(),
    definitions: { ...(moduleScope ? {} : root.let), ...locals },
    bound: new Map(),
    bindings: [],
    pending: new Set(),
    callers: [],
  }
  function fail(env: Env, p: SourcePath, code = 'type', context: ErrorContext = {}): never {
    const span = source.span(env.file, p)
    const related = env.callers.flatMap((c) => {
      const site = source.span(c.file, c.path)
      return site.ok ? [site.value] : []
    })
    throw new EngineFault(
      issue('model.project.' + code, {
        kind: 'rejection',
        phase: 'compile',
        path: p,
        context: {
          file: env.file,
          ...context,
          ...(span.ok && { span: span.value }),
          ...(related.length && { related }),
        },
      }),
    )
  }
  function slot(name: string, from: LinkedFormula | 'u' | 'v', row: boolean): Item {
    if (!symbol.test(name)) return fail(initial, path, 'reference', { name })
    const item = typeof from === 'string' ? number(0) : linkedTypes.get(from)
    const shape = row && typeof from !== 'string' ? item?.item : item
    if (!shape) return fail(initial, path, 'type', { name })
    let slotKey
    do {
      slotKey = 'projectSlot' + ++serial
    } while (Object.hasOwn(root.inputs, slotKey))
    if (typeof from !== 'string') for (const id of from.inputs) dependencies.add(id)
    runtimeSlots.set(slotKey, name)
    schemas[slotKey] = z.json()
    return { ...shape, value: read('input.' + slotKey) }
  }
  function bind(env: Env, item: Item, preferred: string) {
    if (!item.value || typeof item.value !== 'object' || 'read' in item.value) return item
    const name = 'p' + ++serial + '_' + preferred.slice(0, 40)
    env.bindings.push([name, item.value])
    return { ...item, value: read(name) }
  }
  function close(env: Env, item: Item): Item {
    return {
      ...item,
      value: env.bindings.reduceRight<Value>((body, [name, val]) => letIn(name, val, body), item.value),
    }
  }
  function reference(env: Env, key: unknown, p: SourcePath): Item {
    if (typeof key !== 'string' || !Object.hasOwn(env.definitions, key))
      return fail(env, p, 'reference', { name: String(key) })
    const found = env.bound.get(key)
    if (found) return found
    if (env.pending.has(key)) return fail(env, p, 'cycle', { cycle: [...env.pending, key] })
    env.pending.add(key)
    const item = link(env, env.definitions[key], [...env.base, 'let', key])
    env.pending.delete(key)
    const bound = bind(env, item, key)
    env.bound.set(key, bound)
    return bound
  }
  function project(env: Env, base: Item, key: Value, p: SourcePath): Item {
    const type =
      typeof key === 'string' && base.record && Object.hasOwn(base.record, key)
        ? base.record[key]
        : base.item
    if (!type) return fail(env, p, 'reference')
    if (
      base.item &&
      typeof key === 'number' &&
      (!Number.isSafeInteger(key) || key < 0 || key >= (base.count ?? 0))
    )
      return fail(env, p, 'reference')
    return { ...type, value: lookup(base.value, key) }
  }
  function call(env: Env, target: string, args: unknown, p: SourcePath): Item {
    const pieces = target.split('.')
    if (pieces.length > 2 || !pieces.every((x) => symbol.test(x)) || !record(args))
      return fail(env, p, 'reference')
    const file = pieces.length === 2 ? source.resolve(env.file, pieces[0]) : env.file
    const key = pieces.at(-1)!
    const functions = source.modules[file]?.functions
    if (!functions || !Object.hasOwn(functions, key))
      return fail(env, [...p, 'call'], 'reference', { name: target })
    const fn = functions[key],
      address = JSON.stringify([file, key])
    if (stack.includes(address)) return fail(env, p, 'cycle', { cycle: stack.concat(address) })
    if (stack.length >= limits.callDepth)
      return fail(env, p, 'limit', { budget: 'callDepth', limit: limits.callDepth })
    const names = Object.keys(fn.inputs)
    if (names.length !== Object.keys(args).length || names.some((k) => !Object.hasOwn(args, k)))
      return fail(env, [...p, 'with'], 'type', { expected: names })
    const base: SourcePath = ['functions', key]
    const scope: Env = {
      file,
      base,
      locals: new Map(),
      args: new Map(),
      definitions: fn.let ?? {},
      bindings: [],
      bound: new Map(),
      pending: new Set(),
      callers: [...env.callers, { file: env.file, path: [...p, 'call'] }],
    }
    for (const name of names) {
      if (Object.hasOwn(scope.definitions, name)) return fail(scope, [...base, 'let', name], 'reference')
      const item = link(env, args[name], [...p, 'with', name])
      if (!matches(item, fn.inputs[name]))
        return fail(env, [...p, 'with', name], item.unit ? 'unit' : 'type', {
          expected: fn.inputs[name],
        })
      scope.args!.set(name, bind(scope, item, name))
    }
    stack.push(address)
    const output = link(scope, fn.result, [...base, 'result'])
    stack.pop()
    if (!matches(output, fn.returns))
      return fail(scope, [...base, 'returns'], 'type', { expected: fn.returns })
    return close(scope, output)
  }
  function link(env: Env, x: unknown, p: SourcePath): Item {
    if (++nodes > limits.operationNodes)
      return fail(env, p, 'limit', { budget: 'operationNodes', limit: limits.operationNodes })
    if (typeof x === 'number' && Number.isFinite(x)) return { ...number(x), min: x, max: x }
    if (typeof x === 'boolean') return bool(x)
    if (typeof x === 'string') return { kind: 'string', value: x }
    if (!record(x)) return fail(env, p)
    const one = Object.keys(x).length === 1
    if (one && record(x.quality)) {
      if (
        !Object.hasOwn(x.quality, 'preview') ||
        !Object.hasOwn(x.quality, 'detail') ||
        Object.keys(x.quality).length !== 2
      )
        return fail(env, p)
      const before = rows
      const preview = link(env, x.quality.preview, [...p, 'quality', 'preview'])
      const cost = rows - before
      rows = before
      const detail = link(env, x.quality.detail, [...p, 'quality', 'detail'])
      if (JSON.stringify(signature(preview)) !== JSON.stringify(signature(detail))) return fail(env, p)
      if (context.preview) rows = before + cost
      return context.preview ? preview : detail
    }
    if (one && x.seed === true) return number(root.seed)
    if (one && typeof x.input === 'string') {
      const key = x.input
      if (env.args) {
        if (
          env.args === initial.args &&
          !env.args.has(key) &&
          context.args &&
          Object.hasOwn(context.args, key)
        )
          env.args.set(key, slot(key, context.args[key], false))
        return env.args.get(key) ?? fail(env, [...p, 'input'], 'reference', { name: key })
      }
      if (!Object.hasOwn(root.inputs, key)) return fail(env, [...p, 'input'], 'reference', { name: key })
      const raw = root.inputs[key]
      let control
      if ('use' in raw) {
        const [alias, member] = raw.use.split('.')
        control = source.modules[source.resolve(entry, alias)].controls?.[member]
      } else control = raw
      if (!control) return fail(env, p, 'reference')
      const { min, max, step, type } = control
      dependencies.add(key)
      schemas[key] ??= z
        .int()
        .min(min)
        .max(max)
        .refine((n) => (n - min) % step === 0)
      return { ...number(read('input.' + key), type.split('.')[1] as Unit | undefined), min, max }
    }
    if (one && 'ref' in x) return reference(env, x.ref, [...p, 'ref'])
    if (one && typeof x.local === 'string') {
      const name = x.local
      if (
        !env.locals.has(name) &&
        !env.callers.length &&
        context.locals &&
        Object.hasOwn(context.locals, name)
      )
        env.locals.set(name, slot(name, context.locals[name], true))
      return env.locals.get(name) ?? fail(env, [...p, 'local'], 'reference')
    }
    if (one && Array.isArray(x.get) && x.get.length >= 2) {
      let item = reference(env, x.get[0], [...p, 'get', 0])
      for (let i = 1; i < x.get.length; i++) {
        const key = x.get[i]
        if (typeof key !== 'string' && typeof key !== 'number') return fail(env, [...p, 'get', i])
        item = project(env, item, key, [...p, 'get', i])
      }
      return item
    }
    if (one && record(x.fields)) {
      const parts = Object.fromEntries(
        Object.entries(x.fields).map(([k, v]) => [k, link(env, v, [...p, 'fields', k])]),
      )
      return {
        kind: 'record',
        record: parts,
        value: fields(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.value]))),
      }
    }
    if (one && Array.isArray(x.list)) {
      if ((rows += x.list.length) > limits.rows)
        return fail(env, p, 'limit', { budget: 'rows', limit: limits.rows })
      const parts = x.list.map((v, i) => link(env, v, [...p, 'list', i]))
      if (parts.some((a) => JSON.stringify(signature(a)) !== JSON.stringify(signature(parts[0]))))
        return fail(env, p)
      return {
        kind: 'list',
        value: list(...parts.map((a) => a.value)),
        count: parts.length,
        item: parts[0],
      }
    }
    if (Object.keys(x).length !== 2) return fail(env, p)
    if (typeof x.value === 'number' && Number.isFinite(x.value) && typeof x.unit === 'string') {
      if (!units.includes(x.unit as Unit)) return fail(env, [...p, 'unit'], 'unit')
      return { ...number(x.value, x.unit as Unit), min: x.value, max: x.value }
    }
    if ('convert' in x && typeof x.to === 'string') {
      const a = link(env, x.convert, [...p, 'convert']),
        unit = x.to as Unit
      if (
        !a.unit ||
        !units.includes(unit) ||
        (unit === 'deg' || unit === 'rad') !== (a.unit === 'deg' || a.unit === 'rad')
      )
        return fail(env, [...p, 'to'], 'unit')
      const { divide, scale } = conversion(a.unit, unit, p)
      return number((divide ? math.divide : math.multiply)(a.value as Operation<number>, scale), unit)
    }
    if (typeof x.call === 'string' && 'with' in x) return call(env, x.call, x.with, p)
    if (typeof x.op !== 'string' || !Array.isArray(x.args)) return fail(env, p)
    const op = x.op,
      args = x.args
    const at = (i: number) => [...p, 'args', i]
    const arity = (n: number) => {
      if (args.length !== n) fail(env, [...p, 'args'], 'type', { expected: n, actual: args.length })
    }
    const budget = (cost: number) => {
      if (!Number.isSafeInteger(cost) || cost < 0 || (rows += cost) > limits.rows)
        return fail(env, p, 'limit', { budget: 'rows', limit: limits.rows })
      return cost
    }
    if (op === 'collection.map' || op === 'collection.flatMap' || op === 'collection.filter') {
      arity(2)
      const seq = link(env, args[0], at(0)),
        selector = args[1]
      if (
        !seq.item ||
        seq.kind !== 'list' ||
        !record(selector) ||
        typeof selector.as !== 'string' ||
        !symbol.test(selector.as) ||
        !Object.hasOwn(selector, 'by') ||
        Object.keys(selector).length !== 2
      )
        return fail(env, at(1))
      const alias = selector.as
      if (
        env.locals.has(alias) ||
        env.args?.has(alias) ||
        Object.hasOwn(env.definitions, alias) ||
        (!env.callers.length &&
          (Object.hasOwn(context.locals ?? {}, alias) || Object.hasOwn(context.args ?? {}, alias)))
      )
        return fail(env, [...at(1), 'as'], 'reference')
      const name = 'local' + ++serial
      const nested = {
        ...env,
        locals: new Map(env.locals).set(alias, { ...seq.item, value: read(name) }),
      }
      const before = rows
      const item = link(nested, selector.by, [...at(1), 'by'])
      const n = seq.count ?? Infinity
      budget((rows - before) * Math.max(0, n - 1))
      const mode = op === 'collection.map' ? 'map' : op === 'collection.flatMap' ? 'flatMap' : 'filter'
      if ((mode === 'flatMap' && item.kind !== 'list') || (mode === 'filter' && item.kind !== 'boolean'))
        return fail(env, at(1))
      return {
        kind: 'list',
        value: select(mode, seq.value, name, item.value),
        count: budget(mode === 'flatMap' ? n * item.count! : n),
        item: mode === 'flatMap' ? item.item : mode === 'map' ? item : seq.item,
      }
    }
    const a: Item[] = args.map((v, i) => link(env, v, at(i)))
    const same = (i: number, j: number) => {
      if (a[i].unit !== a[j].unit)
        return fail(env, record(args[j]) && 'unit' in args[j] ? [...at(j), 'unit'] : at(j), 'unit', {
          expected: a[i].unit ?? '1',
          actual: a[j].unit ?? '1',
        })
      if (JSON.stringify(signature(a[i])) !== JSON.stringify(signature(a[j]))) fail(env, at(j))
    }
    const numeric = (i: number): Operation<number> => {
      if (a[i]?.kind !== 'number') return fail(env, at(i))
      return a[i].value as Operation<number>
    }
    const logical = (i: number): Operation<boolean> => {
      if (a[i]?.kind !== 'boolean') return fail(env, at(i))
      return a[i].value as Operation<boolean>
    }
    if (op === 'logic.choose') {
      arity(3)
      same(1, 2)
      return {
        ...a[1],
        value: logic.choose(logical(0), a[1].value, a[2].value),
        min: Math.min(a[1].min ?? -Infinity, a[2].min ?? -Infinity),
        max: Math.max(a[1].max ?? Infinity, a[2].max ?? Infinity),
        count: Math.max(a[1].count ?? 0, a[2].count ?? 0),
      }
    }
    if (op === 'logic.not') {
      arity(1)
      return bool(logic.not(logical(0)))
    }
    if (op === 'logic.or' || op === 'logic.and') {
      if (!a.length) return fail(env, p)
      return bool((op === 'logic.or' ? logic.or : logic.and)(...a.map((_, i) => logical(i))))
    }
    if (op === 'logic.xor') {
      arity(2)
      return bool(logic.xor(logical(0), logical(1)))
    }
    if (op === 'compare.equals') {
      arity(2)
      same(0, 1)
      return bool(compare.equals(a[0].value, a[1].value))
    }
    if (op === 'compare.between') {
      arity(3)
      same(0, 1)
      same(0, 2)
      return bool(compare.between(numeric(0), numeric(1), numeric(2)))
    }
    if (Object.hasOwn(predicates, op)) {
      arity(2)
      same(0, 1)
      return bool(predicates[op as keyof typeof predicates](numeric(0), numeric(1)))
    }
    if (Object.hasOwn(unary, op)) {
      arity(1)
      return number(unary[op as keyof typeof unary](numeric(0)), a[0].unit)
    }
    if (Object.hasOwn(binary, op)) {
      arity(2)
      same(0, 1)
      return number(binary[op as keyof typeof binary](numeric(0), numeric(1)), a[0].unit)
    }
    if (Object.hasOwn(plain, op)) {
      arity(1)
      if (a[0].unit) return fail(env, at(0), 'unit')
      return number(plain[op as keyof typeof plain](numeric(0)))
    }
    if (Object.hasOwn(trig, op)) {
      arity(1)
      if (a[0].unit !== 'rad') return fail(env, at(0), 'unit')
      return number(trig[op as keyof typeof trig](numeric(0)))
    }
    if (Object.hasOwn(inverse, op)) {
      arity(1)
      if (a[0].unit) return fail(env, at(0), 'unit')
      return number(inverse[op as keyof typeof inverse](numeric(0)), 'rad')
    }
    if (op === 'math.atan2') {
      arity(2)
      same(0, 1)
      return number(math.atan2(numeric(0), numeric(1)), 'rad')
    }
    if (op === 'math.multiply' || op === 'math.divide') {
      arity(2)
      const mult = op === 'math.multiply'
      if (a[1].unit && (mult ? !!a[0].unit : a[0].unit !== a[1].unit)) return fail(env, at(1), 'unit')
      return number(
        (mult ? math.multiply : math.divide)(numeric(0), numeric(1)),
        mult ? (a[0].unit ?? a[1].unit) : a[1].unit ? undefined : a[0].unit,
      )
    }
    if (op === 'math.interpolate' || op === 'math.blend') {
      arity(3)
      same(0, 1)
      if (a[2].unit) return fail(env, at(2), 'unit')
      return number(
        (op === 'math.interpolate' ? math.interpolate : math.blend)(numeric(0), numeric(1), numeric(2)),
        a[0].unit,
      )
    }
    if (op === 'vector.vec2' || op === 'vector.vec3' || op === 'vector.vec4') {
      arity(Number(op.at(-1)))
      for (let i = 1; i < a.length; i++) same(0, i)
      const value =
        a.length === 2
          ? vector.vec2(numeric(0), numeric(1))
          : a.length === 3
            ? vector.vec3(numeric(0), numeric(1), numeric(2))
            : vector.vec4(numeric(0), numeric(1), numeric(2), numeric(3))
      return { kind: 'vector', count: a.length, item: a[0], value, unit: a[0].unit }
    }
    // Shape constructors use the same checked operations as handwritten engine declarations.
    if (op.startsWith('geometry.') || op.startsWith('transform.')) {
      const operand = (i: number, kind: Item['kind'], unit?: Unit, width?: number) => {
        if (a[i]?.kind !== kind || (width !== undefined && a[i].count !== width)) return fail(env, at(i))
        if (a[i].unit !== unit) return fail(env, at(i), 'unit')
        return a[i].value as Operation<any>
      }
      const profile = (width: number) => {
        if (a[0]?.item?.count !== width || a[0].item.unit !== 'm') return fail(env, at(0), 'unit')
        return operand(0, 'list')
      }
      const shape = (value: Value): Item => ({ kind: 'geometry', value })
      const matrix = (value: Value): Item => ({ kind: 'transform', value })
      switch (op) {
        case 'geometry.box':
          arity(1)
          return shape(
            geometry.box(
              a[0].kind === 'vector' ? operand(0, 'vector', 'm', 3) : operand(0, 'number', 'm'),
            ),
          )
        case 'geometry.extrude':
          if (a.length < 2 || a.length > 4) return fail(env, p)
          return shape(
            geometry.extrude(
              profile(2),
              operand(1, 'number', 'm'),
              a[2] ? operand(2, 'number', 'm') : 0,
              a[3] ? operand(3, 'number') : 0.6,
            ),
          )
        case 'geometry.revolve':
          if (a.length < 1 || a.length > 4) return fail(env, p)
          return shape(
            geometry.revolve(
              profile(2),
              a[1] ? operand(1, 'number') : 32,
              a[2] ? operand(2, 'boolean') : false,
              a[3] ? operand(3, 'number') : 0.6,
            ),
          )
        case 'geometry.tube':
          if (a.length < 2 || a.length > 3) return fail(env, p)
          return shape(
            geometry.tube(profile(3), operand(1, 'number', 'm'), a[2] ? operand(2, 'number') : 12),
          )
        case 'geometry.transform':
          arity(2)
          return shape(geometry.transform(operand(0, 'geometry'), operand(1, 'transform')))
        case 'transform.identity':
          arity(0)
          return matrix(transform.identity())
        case 'transform.translate':
          arity(1)
          return matrix(transform.translate(operand(0, 'vector', 'm', 3)))
        case 'transform.scale':
          arity(1)
          return matrix(
            transform.scale(
              a[0].kind === 'vector' ? operand(0, 'vector', undefined, 3) : operand(0, 'number'),
            ),
          )
        case 'transform.rotateX':
          arity(1)
          return matrix(transform.rotateX(operand(0, 'number', 'rad')))
        case 'transform.rotateY':
          arity(1)
          return matrix(transform.rotateY(operand(0, 'number', 'rad')))
        case 'transform.rotateZ':
          arity(1)
          return matrix(transform.rotateZ(operand(0, 'number', 'rad')))
        case 'transform.compose':
          if (a.length < 2) return fail(env, p)
          return matrix(
            transform.compose(
              operand(0, 'transform'),
              operand(1, 'transform'),
              ...a.slice(2).map((_, i) => operand(2 + i, 'transform')),
            ),
          )
      }
    }
    if (op === 'rows.lookup') {
      arity(2)
      if (a[0].item && (a[1].kind !== 'number' || a[1].unit)) return fail(env, at(1))
      return project(env, a[0], a[1].value, at(1))
    }
    if (op === 'collection.range') {
      arity(2)
      if (a[0].unit || a[1].unit) return fail(env, p, 'unit')
      const count = budget(Math.max(0, (a[1].max ?? Infinity) - (a[0].min ?? -Infinity)))
      return { kind: 'list', item: number(0), count, value: collection.range(numeric(0), numeric(1)) }
    }
    if (
      op === 'collection.first' ||
      op === 'collection.count' ||
      op === 'collection.limit' ||
      op === 'collection.zip'
    ) {
      arity(op === 'collection.first' || op === 'collection.count' ? 1 : 2)
      const seq = a[0],
        source = seq.value as Operation<unknown[]>
      if (seq.kind !== 'list') return fail(env, at(0))
      if (op === 'collection.count')
        return { ...number(collection.count(source)), min: 0, max: seq.count }
      if (op === 'collection.first') {
        if (!seq.item) return fail(env, p)
        return { ...seq.item, value: collection.first(source) }
      }
      if (op === 'collection.limit') {
        if (a[1].unit) return fail(env, at(1), 'unit')
        return {
          ...seq,
          count: budget(Math.min(seq.count!, a[1].max ?? Infinity)),
          value: collection.limit(source, numeric(1)),
        }
      }
      if (a[1].kind !== 'list') return fail(env, at(1))
      same(0, 1)
      return {
        kind: 'list',
        count: budget(Math.min(seq.count!, a[1].count!)),
        item: { kind: 'list', item: seq.item, count: 2, value: null },
        value: collection.zip(source, a[1].value as Operation<unknown[]>),
      }
    }
    return fail(env, [...p, 'op'], 'external', { name: op })
  }
  const item = close(initial, link(initial, expression, path))
  checkTree(item.value, limits.operationNodes)
  const plan = checked(compile(item.value, { inputs: schemas }))
  const names = Object.keys(schemas)
  const sample =
    context.locals && Object.values(context.locals).some((v) => v === 'u' || v === 'v')
      ? linkQuery(plan.document, kernels).open()
      : undefined
  const result: LinkedFormula = {
    inputs: [...dependencies],
    unit: item.unit,
    type: signature(item),
    document: plan.document,
    accepts(expected) {
      return matches(item, expected)
    },
    read(values, slots = {}) {
      const bindings = Object.fromEntries(
        names.map((k) => [k, runtimeSlots.has(k) ? slots[runtimeSlots.get(k)!] : values[k]]),
      )
      if (sample) return sample.read(bindings)
      return checked(execute(plan, { inputs: bindings }))
    },
  }
  linkedTypes.set(result, item)
  return result
}
