import { linkOperation } from './project-operation.js'
import { createsPoint, sampleProfile, type SampleRun } from './project-sampling.js'
import {
  projectLookup,
  projectField,
  projectName as safe,
  projectMath as operations,
} from './project-math.js'
import { roundOutline } from '../geometry/tessellation/shapes.js'
import { EngineFault, issue, type Result, type SourcePath } from '../result.js'
import type { ProjectOutput } from './project-output.js'
import type { ProjectLimits, ProjectSource } from './project-source.js'

export const unwrapProject = <T>(r: Result<T>): T => {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export function rejectProject(code: string, path: SourcePath, detail = ''): never {
  throw new EngineFault(
    issue(code.startsWith('model.') || code.startsWith('schema.') ? code : 'model.project.' + code, {
      kind: 'rejection',
      phase: 'compile',
      path,
      context: { detail },
    }),
  )
}
type Dict = Record<string, any>
type Run = SampleRun & { out: ProjectOutput; reserve: (n: { rows: number }) => void }
type Closure = (...args: any[]) => any
type Read = { (r: Run, slots: any[]): any; direct?: Method }
type Method = (r: Run, args: any[]) => any
type Names = Map<string, number>
/** Every result is a new array. Inputs are evaluated left to right, including effects. */
function collect(readers: Read[]): Read {
  const [a, b, c] = readers
  switch (readers.length) {
    case 0:
      return () => []
    case 1:
      return (r, s) => [a(r, s)]
    case 2:
      return (r, s) => [a(r, s), b(r, s)]
    case 3:
      return (r, s) => [a(r, s), b(r, s), c(r, s)]
    default:
      return (r, s) => readers.map((get) => get(r, s))
  }
}
function array(x: unknown) {
  return Array.isArray(x) ? x : rejectProject('type', [], 'list required')
}
/** Lexically scoped, higher order prototype declarations. The only outputs go to the candidate batch. */
export function projectFunctions(source: ProjectSource, limits: ProjectLimits) {
  const registry = new Map<string, Method>(),
    active = new Set<string>()
  let operators: ReturnType<typeof operations> | undefined
  const make = new Map<string, [number, number]>([
    ['panel', [4, 7]],
    ['pad', [3, 6]],
    ['spin', [3, 6]],
    ['sheet', [4, 5]],
    ['sheetRaw', [4, 5]],
    ['tube', [3, 4]],
    ['pads', [2, 2]],
  ])
  const unary = new Set([
    'round',
    'neg',
    'sin',
    'cos',
    'tan',
    'sqrt',
    'abs',
    'exp',
    'normalize',
    'toArray',
    'not',
    'reverse',
  ])
  const ternary = new Set(['each', 'choose', 'addScaledVector'])

  const guard = (r: Run) => {
    if (++r.steps > limits.totalNodes * 12 || ++r.depth > limits.callDepth)
      rejectProject('limit', ['callDepth'])
  }
  function link(file: string, key: string): Method {
    const addr = file + '#' + key
    const found = registry.get(addr)
    if (found) return found
    if (active.has(addr)) rejectProject('cycle', [file, key])
    if (active.size > limits.callDepth) rejectProject('limit', [file, key])
    active.add(addr)
    const definition = source.modules[file]?.functions?.[key]
    if (!definition) return rejectProject('reference', [file, key])
    const inputs = Object.keys(definition.inputs)
    const result = definition.result as Dict
    const site = [file, 'functions', key, 'result']
    if (
      !result ||
      typeof result !== 'object' ||
      Array.isArray(result) ||
      Number(Object.hasOwn(result, 'operation')) + Number(Object.hasOwn(result, 'compose')) !== 1 ||
      Object.keys(result).some((k) => !['parameters', 'operation', 'compose'].includes(k))
    )
      rejectProject('type', site, 'Expected one operation or compose result')
    // Positional applications carry a signature. Reordering a mapping in YAML/JSON
    // must not silently swap the meaning of two same-typed arguments.
    const params: string[] =
      inputs.length <= 1 && result.parameters === undefined ? inputs : result.parameters
    if (
      !Array.isArray(params) ||
      params.length !== inputs.length ||
      new Set(params).size !== inputs.length ||
      !params.every((k) => safe(k) && Object.hasOwn(definition.inputs, k))
    )
      rejectProject('type', [...site, 'parameters'], 'Expected a permutation of input names')
    const required = params.findLastIndex((k) => !(definition.inputs[k] as Dict)?.optional) + 1
    let method: Method
    if (result?.operation) {
      const evaluate = linkOperation(result.operation, definition.inputs, limits)
      method = (r, a) => evaluate(Object.fromEntries(params.map((k, i) => [k, a[i]])), r.reserve)
    } else {
      let number = 0
      const locations = new WeakMap<object, SourcePath>()
      function locate(node: unknown, path: SourcePath) {
        if (!node || typeof node !== 'object') return
        if (Array.isArray(node) && node[0] === 'make') locations.set(node, path)
        for (const [k, v] of Object.entries(node))
          locate(v, [...path, Array.isArray(node) ? Number(k) : k])
      }
      locate(result, ['functions', key, 'result'])
      const path = [file, 'functions', key]
      const fail = (s: unknown): never => rejectProject('type', path, String(s))
      function bind(names: Names, target: any): (slots: any[], value: any) => void {
        if (typeof target === 'string') {
          if (!safe(target)) fail(target)
          const index = number++
          names.set(target, index)
          return (s, v) => {
            s[index] = v
          }
        }
        const pairs: any[][] = Array.isArray(target)
          ? target.map((k, i) => [i, k])
          : array(target?.fields)
        const set = pairs.filter(([, k]) => k !== null).map(([i, k]) => [i, bind(names, k)] as const)
        return (s, v) => {
          for (const [i, put] of set) put(s, projectLookup(v, i))
        }
      }
      function term(x: any, names: Names): Read {
        if (typeof x === 'string' && x.startsWith('$')) {
          const name = x.slice(1)
          if (name === 'preview') return (r) => r.out.preview
          if (names.has(name)) {
            const index = names.get(name)!
            return (_, s) => s[index]
          }
          if (name === 'roundOutline')
            return (r) => (profile: any, radius: number, steps: number) => {
              if (!Number.isInteger(steps) || steps < 1 || steps > limits.axis) fail(steps)
              r.reserve({ rows: array(profile).length * (steps + 1) })
              return roundOutline(profile, radius, steps)
            }
          const split = name.split('.')
          if (split.length > 2 || !split.every(safe)) fail(name)
          const target = split.length === 1 ? file : source.resolve(file, split[0])
          const f = link(target, split.at(-1)!)
          const read: Read =
            (r) =>
            (...a: any[]) =>
              f(r, a)
          read.direct = f
          return read
        }
        if (!Array.isArray(x)) {
          if (x === undefined || (x !== null && typeof x === 'object')) fail(x)
          return () => x
        }
        const [op, ...a] = x
        if (typeof op !== 'string') fail('operation')
        if (op === 'call' || op === 'hypot' || op === 'min' || op === 'max') {
          if (!a.length) fail(op)
        } else if (
          op !== 'make' &&
          op !== 'fields' &&
          op !== 'list' &&
          op !== 'parts' &&
          a.length !== (unary.has(op) ? 1 : ternary.has(op) ? 3 : 2)
        )
          fail(op)
        const read = (v: any) => term(v, names)
        if (op === 'let') {
          const local = new Map(names)
          const steps = array(a[0]).map(([n, v]) => {
            const get = term(v, local),
              set = bind(local, n)
            if (createsPoint(v)) {
              return (r: Run, s: any[]) => {
                const fn = get(r, s)
                set(s, r.grid ? fn : sampleProfile(r, fn, limits.totalNodes * 12))
              }
            }
            return (r: Run, s: any[]) => set(s, get(r, s))
          })
          const result = term(a[1], local)
          return (r, s) => {
            for (const step of steps) step(r, s)
            return result(r, s)
          }
        }
        if (op === 'fn') {
          const local = new Map(names)
          const defaults = array(a[0]).map((n) => {
            const value = n?.fallback === undefined ? undefined : term(n.fallback, local),
              put = bind(local, n?.name ?? n)
            return (s: any[], v: any, r: Run) => put(s, v ?? value?.(r, s))
          })
          const result = term(a[1], local)
          return (r, s) =>
            (...args: any[]) => {
              guard(r)
              const frame = s.slice()
              for (let i = 0; i < defaults.length; i++) defaults[i](frame, args[i], r)
              const v = result(r, frame)
              r.depth--
              return v
            }
        }
        if (op === 'fields') {
          const entries = a.map(([k, v]) => {
            if (!safe(k)) fail(k)
            return [k, read(v)] as const
          })
          return (r, s) => {
            const obj: Dict = Object.create(null)
            for (const [k, get] of entries) {
              if (k === 'spread') Object.assign(obj, get(r, s))
              else obj[k] = get(r, s)
            }
            return obj
          }
        }
        if (op === 'list') {
          const entries = a.map((v) =>
            Array.isArray(v) && v[0] === 'spread'
              ? { spread: true, get: read(v[1]) }
              : { spread: false, get: read(v) },
          )
          if (entries.every((e) => !e.spread)) return collect(entries.map((e) => e.get))
          return (r, s) => {
            const result = []
            for (const { get, spread } of entries) {
              const v = get(r, s)
              if (spread) {
                const list = array(v)
                r.reserve({ rows: list.length })
                for (const item of list) result.push(item)
              } else result.push(v)
            }
            return result
          }
        }
        if (op === 'each') {
          const rows = read(a[1]),
            local = new Map(names),
            put = bind(local, a[0]),
            body = term(a[2], local)
          return (r, s) => {
            const xs = array(rows(r, s)),
              prefix = r.out.key
            r.reserve({ rows: xs.length })
            for (const [i, v] of xs.entries()) {
              r.out.key = [...prefix, i]
              put(s, v)
              body(r, s)
            }
            r.out.key = prefix
          }
        }
        if (op === 'make') {
          const [tag, ...rest] = a
          const arity = make.get(tag)
          if (!arity || rest.length < arity[0] || rest.length > arity[1]) fail(tag)
          const getters = rest.map(read)
          const id = number++
          return (r, s) => {
            const values = getters.map((get) => get(r, s) ?? undefined)
            if (typeof values[0] !== 'string' || !Object.hasOwn(source.root.finishes ?? {}, values[0]))
              fail(values[0])
            const prefix = r.out.key
            r.out.key = [...prefix, file, key, id]
            r.out.origin = { file, path: locations.get(x) ?? path }
            if (
              (tag === 'sheet' || tag === 'sheetRaw') &&
              (values[1] > limits.axis || values[2] > limits.axis)
            )
              rejectProject('limit', path, 'axis')
            const emit = r.out[tag as 'panel'] as Closure
            const parent = r.grid
            if (parent) parent.effects++
            if (tag === 'sheet' || tag === 'sheetRaw')
              r.grid = { profiles: new Map(), remaining: Math.min(2048, limits.samples), effects: 0 }
            try {
              emit.apply(r.out, values)
            } finally {
              r.grid = parent
              r.out.key = prefix
            }
          }
        }
        const args = a.map(read),
          [left, right, last] = args
        if (op === 'choose') return (r, s) => (left(r, s) ? right(r, s) : last(r, s))
        if (op === '&&') return (r, s) => left(r, s) && right(r, s)
        if (op === '||') return (r, s) => left(r, s) || right(r, s)
        if (op === 'range')
          return (r, s) => {
            const start = left(r, s),
              n = right(r, s) - start
            if (!Number.isSafeInteger(start) || n < 0 || !Number.isSafeInteger(n)) fail(n)
            r.reserve({ rows: n })
            return Array.from({ length: n }, (_, i) => i + start)
          }
        if (op === 'map' || op === 'forEach')
          return (r, s) => {
            const xs = array(left(r, s)),
              f = right(r, s)
            r.reserve({ rows: xs.length })
            if (typeof f !== 'function') fail(op)
            if (op === 'map') return xs.map((v, i) => f(v, i))
            const prefix = r.out.key
            for (const [i, v] of xs.entries()) {
              r.out.key = [...prefix, i]
              f(v, i)
            }
            r.out.key = prefix
          }
        if (op === 'parts')
          return (r, s) => {
            for (const get of args) get(r, s)
          }
        if (op === 'get') {
          const field = projectField(a[1])
          if (field) return (r, s) => field(left(r, s))
        }
        if (op === 'call') {
          const rest = collect(args.slice(1))
          const invoke = left.direct
          if (invoke) return (r, s) => invoke(r, rest(r, s))
          return (r, s) => {
            const f = left(r, s)
            if (typeof f !== 'function') fail(op)
            return f(...rest(r, s))
          }
        }
        const f = (operators ??= operations()).get(op)
        if (!f) return rejectProject('external', path, String(op))
        if (args.length === 1) return (r, s) => f(left(r, s))
        if (args.length === 2) return (r, s) => f(left(r, s), right(r, s))
        return (r, s) => f(...args.map((get) => get(r, s)))
      }
      const names: Names = new Map()
      const constants = Object.entries(definition.let ?? {}).map(([k, v]) => {
        const value = term(v, names)
        return [bind(names, k), value] as const
      })
      // For required positional parameters the argument array already is a private lexical
      // frame. Keep the general binder for defaults and definitions with outer constants.
      if (!constants.length && params.every((k) => !(definition.inputs[k] as Dict)?.optional)) {
        for (const key of params) bind(names, key)
        const run = term(result.compose, names)
        method = (r, slots) => {
          guard(r)
          // A null argument with no fallback has the same meaning as in fn.
          for (let i = 0; i < params.length; i++) if (slots[i] === null) slots[i] = undefined
          const value = run(r, slots)
          r.depth--
          return value
        }
      } else {
        const f = term(
          [
            'fn',
            params.map((k) => {
              const spec = definition.inputs[k] as any
              return spec?.optional ? { name: k, fallback: spec.fallback } : k
            }),
            result.compose,
          ],
          names,
        )
        method = (r, a) => {
          const slots: any[] = []
          for (const [put, v] of constants) put(slots, v(r, slots))
          return f(r, slots)(...a)
        }
      }
    }
    active.delete(addr)
    const invoke: Method = (r, args) => {
      if (args.length > params.length || args.length < required)
        rejectProject('type', site, 'Wrong argument count')
      return method(r, args)
    }
    registry.set(addr, invoke)
    return invoke
  }
  return (file: string, key: string) => {
    const method = link(file, key)
    const def = source.modules[file].functions![key]
    const input = Object.keys(def.inputs)
    const order = ((def.result as Dict).parameters ?? input).map((name: string) => input.indexOf(name))
    return (out: ProjectOutput, args: any[], reserve: Run['reserve']) => {
      const run: Run = {
        out,
        steps: 0,
        depth: 0,
        reserve(charge) {
          if (run.grid) run.grid.effects++
          reserve(charge)
        },
      }
      return method(
        run,
        order.map((i: number) => args[i]),
      )
    }
  }
}
