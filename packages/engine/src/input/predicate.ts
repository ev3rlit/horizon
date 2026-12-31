import { z } from 'zod'
import * as operation from '../operation/index.js'
import { id } from '../identifier.js'

export type Decision = boolean | null
type Sources = Record<string, unknown>
type Env = {
  slot: number
  previous: Decision
  read: (id: string) => unknown
  context: (id: string) => Decision
}
export type Predicate = {
  source: unknown
  dependencies: string[]
  contexts: string[]
  evaluate: (env: Env) => Decision
}
export const playerSlot = () => operation.inputs({ playerSlot: z.number() }).playerSlot
export const active = (name: string) => ({ context: name })
export const source = (name: string) => ({ source: name })
export const hysteresis = (name: string, enter: number, exit: number) => ({ source: name, enter, exit })

/** Replace query ports with immutable projections captured at one input cut.
 * Do not subscribe to several independently moving tables in the same plan. */
export function predicate(source: unknown): Predicate | undefined {
  const dependencies = new Set<string>(),
    contexts = new Set<string>()
  const evaluate = build(source)
  if (evaluate) return { source, dependencies: [...dependencies], contexts: [...contexts], evaluate }
  function build(value: unknown): Predicate['evaluate'] | undefined {
    if (typeof value === 'boolean') return () => value
    if (!value || typeof value !== 'object') return
    const obj = value as Sources
    if (
      typeof obj.context === 'string' &&
      id.safeParse(obj.context).success &&
      Object.keys(obj).length === 1
    ) {
      const key = obj.context
      contexts.add(key)
      return (env) => env.context(key)
    }
    if (typeof obj.source === 'string' && id.safeParse(obj.source).success) {
      const key = obj.source,
        enter = obj.enter,
        exit = obj.exit
      dependencies.add(key)
      if (Object.keys(obj).length === 1)
        return (env) => {
          const result = env.read(key)
          return typeof result === 'boolean' ? result : null
        }
      if (
        typeof enter !== 'number' ||
        typeof exit !== 'number' ||
        exit >= enter ||
        Object.keys(obj).length !== 3
      )
        return
      return (env) => {
        const v = env.read(key)
        return typeof v === 'number' ? (env.previous ? v > exit : v >= enter) : null
      }
    }
    const op = obj.op
    if (op === 'not' || op === 'and' || op === 'or') {
      if (!Array.isArray(obj.args) || !obj.args.length || (op === 'not' && obj.args.length !== 1)) return
      const subs = obj.args.map(build)
      if (subs.includes(undefined)) return
      return (env) => {
        let missing = false
        for (const sub of subs) {
          const v = sub!(env)
          if (op === 'not') return v === null ? null : !v
          if (v === null) missing = true
          else if (v === (op === 'or')) return v
        }
        return missing ? null : op === 'and'
      }
    }
    const slots: Record<string, z.ZodType> = {}
    const reads: { slot: string; name: string; fields: Record<string, string> }[] = []
    function replace(node: unknown): unknown {
      if (!node || typeof node !== 'object') return node
      if (Array.isArray(node)) return node.map(replace)
      const o = node as Sources
      if (o.read === 'input.playerSlot') slots.playerSlot = z.number()
      if (o.op === 'queryRows' && Array.isArray(o.args)) {
        const [name, params] = o.args
        if (
          !id.safeParse(name).success ||
          !params?.fields ||
          Object.values(params.fields).some((v) => typeof v !== 'string')
        )
          throw Error('query')
        const slot = 'rows' + reads.length
        slots[slot] = z.array(z.looseObject({}))
        dependencies.add(name)
        reads.push({ slot, name, fields: params.fields })
        return { read: 'input.' + slot }
      }
      return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, replace(v)]))
    }
    const compiled = operation.compile(replace(value) as operation.Declaration, { inputs: slots })
    if (!compiled.ok) return
    return (env) => {
      const inputs: Sources = slots.playerSlot ? { playerSlot: env.slot } : {}
      for (const { name, slot, fields } of reads) {
        const rows = env.read(name)
        if (!Array.isArray(rows)) return null
        const mapped: Sources[] = []
        for (const row of rows) {
          if (!row || typeof row !== 'object') return null
          const record: Sources = {}
          for (const [key, path] of Object.entries(fields)) {
            const result = path
              .split('.')
              .reduce((v, k) => (v && Object.hasOwn(v, k) ? v[k] : undefined), row)
            if (result === undefined) return null
            record[key] = result
          }
          mapped.push(record)
        }
        inputs[slot] = mapped
      }
      const result = operation.execute(compiled.value, { inputs })
      return result.ok && typeof result.value === 'boolean' ? result.value : null
    }
  }
}
