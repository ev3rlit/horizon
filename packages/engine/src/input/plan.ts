import { z } from 'zod'
import { freeze, checkTree, sameData } from '../declarations.js'
import { issue, err, ok, type Result } from '../result.js'
import { id } from '../identifier.js'
import * as device from '../device/index.js'
import * as pattern from '../pattern/index.js'
import { predicate, type Predicate } from './predicate.js'
import { transformer, type TransformFn } from './values.js'

const valueType = z.enum([
  'boolean',
  'scalar',
  'vector2',
  'vector3',
  'quaternion',
  'transform',
  'string',
  'enum',
  'struct',
  'array',
  'reference',
])
const actionSchema = z.strictObject({
  id,
  type: valueType,
  aggregate: z
    .enum([
      'any',
      'sum',
      'move',
      'average',
      'min',
      'max',
      'first',
      'last',
      'latest',
      'weighted',
      'maxMagnitude',
    ])
    .optional(),
  neutral: z.json().optional(),
  unit: z.string().optional(),
  schema: z.record(z.string(), z.json()).optional(),
})
const consume = z.enum(['matched', 'propagate', 'fallback'])
const transform = z.strictObject({
  direction: z.array(z.number()).min(1).max(3).optional(),
  deadZone: z.number().min(0).lt(1).optional(),
  power: z.number().positive().optional(),
  scale: z.number().nonnegative().optional(),
  invert: z.boolean().optional(),
  unit: z.string().optional(),
  expression: z.json().optional(),
  time: z
    .union([
      z.strictObject({ op: z.literal('smooth'), alpha: z.number().min(0).max(1) }),
      z.strictObject({ op: z.enum(['integrate', 'differentiate']), unit: z.literal('seconds') }),
    ])
    .optional(),
})
const mappingSchema = z.strictObject({
  id,
  from: z.string(),
  to: id,
  trigger: pattern.schema.optional(),
  transform: transform.optional(),
  consume: consume.optional(),
  order: z.int().optional(),
  weight: z.number().nonnegative().optional(),
  inherit: z.boolean().optional(),
})
const contextSchema = z.strictObject({
  id,
  active: z.union([z.boolean(), z.record(z.string(), z.json())]).default(true),
  priority: z.int().default(0),
  order: z.int().optional(),
  consume: consume.optional(),
  exclusive: id.optional(),
  mappings: z.array(mappingSchema),
})
export const schema = z.strictObject({
  kind: z.literal('semanticInput'),
  version: z.literal(1),
  actions: z.array(actionSchema),
  contexts: z.array(contextSchema),
})
export type Action = z.infer<typeof actionSchema>
export type Transform = z.infer<typeof transform>
export type Mapping = z.infer<typeof mappingSchema>
export type Context = z.infer<typeof contextSchema>
export type Document = z.infer<typeof schema>
export type Rule = {
  key: string
  context: Context
  mapping: Mapping
  action: Action
  transform: TransformFn
  policy: z.infer<typeof consume>
  channels: string[]
}
export type Plan = Readonly<{
  document: Document
  catalog: device.Catalog
  rules: Rule[]
  conditions: Record<string, Predicate>
  dependencies: Record<string, string[]>
  conflicts: { channel: string; first: string; second: string; tie: boolean }[]
  routes: Record<string, Rule[]>
}>

/** Define an action independent of its producers. */
export function action<const A extends Omit<Action, 'id'>>(name: string, options: A) {
  return freeze({ id: name, ...options })
}
/** A mapping owns one stable name within its context. */
export function bind(
  name: string,
  from: string,
  to: Action | string,
  options: Omit<Mapping, 'id' | 'from' | 'to'> | pattern.Pattern = {},
): Mapping {
  return {
    id: name,
    from,
    to: typeof to === 'string' ? to : to.id,
    ...('op' in options ? { trigger: options } : options),
  }
}
export function context(
  name: string,
  options: Omit<Context, 'id' | 'active' | 'priority'> & { active?: unknown; priority?: number },
): Context {
  return { active: true, priority: 0, ...options, id: name } as Context
}
/** Detach the document before freezing. No collection, reads or host effects. */
export function define(options: Pick<Document, 'actions' | 'contexts'>): Document {
  return freeze(structuredClone({ ...options, kind: 'semanticInput' as const, version: 1 as const }))
}
export function failure(
  code: string,
  path: (string | number)[] = [],
  context: Record<string, string | number> = {},
) {
  return err(
    issue('input.' + code, {
      kind: 'rejection',
      phase: path.length ? 'compile' : 'runtime',
      path,
      context,
    }),
  )
}
export function neutral(action: Action): unknown {
  if ('neutral' in action) return action.neutral
  switch (action.type) {
    case 'boolean':
      return false
    case 'scalar':
      return 0
    case 'vector2':
      return [0, 0]
    case 'vector3':
      return [0, 0, 0]
    case 'string':
      return ''
    default:
      return null
  }
}
export function valueChannel(a: Action): device.Channel {
  return { ...a.schema, type: a.type } as device.Channel
}
const compareId = (l: string, r: string) => (l < r ? -1 : l > r ? 1 : 0)
export const compareContexts = (a: Context, b: Context) =>
  b.priority - a.priority || (a.order ?? 0) - (b.order ?? 0) || compareId(a.id, b.id)
function unique<T extends { id: string }>(list: T[]) {
  return new Set(list.map((a) => a.id)).size === list.length
}

/** Validate and index a detached versioned document. Reuse only unchanged pure work. */
export function compile(
  doc: unknown,
  catalog: device.Catalog = device.catalog,
  previous?: Plan,
): Result<Plan> {
  try {
    checkTree(doc)
    const parsed = schema.safeParse(doc)
    if (!parsed.success) {
      const e = parsed.error.issues[0]!
      return failure(e.code === 'unrecognized_keys' ? 'field' : 'schema', [
        ...e.path.map((v) => (typeof v === 'symbol' ? String(v) : v)),
        ...(e.code === 'unrecognized_keys' ? [e.keys[0]!] : []),
      ])
    }
    const document = parsed.data
    if (!unique(document.actions) || !unique(document.contexts))
      return failure('duplicate', ['actions', 'contexts'])
    for (const [i, a] of document.actions.entries()) {
      if (
        (a.aggregate === 'any' && a.type !== 'boolean') ||
        (a.aggregate === 'move' && a.type !== 'vector2') ||
        (['sum', 'average', 'weighted', 'maxMagnitude', 'min', 'max'].includes(a.aggregate ?? '') &&
          !['scalar', 'vector2', 'vector3'].includes(a.type))
      )
        return failure('type', ['actions', i, 'aggregate'])
      if (a.neutral != null && !device.valid(valueChannel(a), a.neutral))
        return failure('type', ['actions', i, 'neutral'])
    }
    const rules: Rule[] = [],
      conditions: Plan['conditions'] = Object.create(null),
      dependencies: Plan['dependencies'] = Object.create(null),
      routes: Plan['routes'] = Object.create(null),
      conflicts: Plan['conflicts'] = []
    const prior = new Map(previous?.rules.map((r) => [r.key, r]))
    for (const [ci, c] of document.contexts.entries()) {
      const path = ['contexts', ci]
      if (!unique(c.mappings)) return failure('duplicate', [...path, 'mappings'])
      const priorCondition = previous?.conditions[c.id]
      const condition =
        priorCondition && sameData(priorCondition.source, c.active)
          ? priorCondition
          : predicate(c.active)
      if (!condition) return failure('condition', [...path, 'active'])
      conditions[c.id] = condition
      dependencies[c.id] = condition.dependencies
      for (const [mi, m] of c.mappings.entries()) {
        const at = [...path, 'mappings', mi]
        const channel = Object.hasOwn(catalog, m.from) ? catalog[m.from] : undefined
        const action = document.actions.find((a) => a.id === m.to)
        if (!action) return failure('reference', [...at, 'to'])
        if (!channel || channel.direction === 'output' || channel.sensitive)
          return failure('channel', [...at, 'from'])
        const t = m.trigger,
          f = m.transform
        const channels = t && 'channels' in t ? [...new Set([m.from, ...t.channels])] : [m.from]
        if (t && 'channel' in t) channels.push(t.channel)
        if (
          channels.some(
            (k) =>
              !Object.hasOwn(catalog, k) || catalog[k]!.direction === 'output' || catalog[k]!.sensitive,
          )
        )
          return failure('channel', [...at, 'trigger'])
        const output = f?.direction
          ? ['', 'scalar', 'vector2', 'vector3'][f.direction.length]
          : t && 'threshold' in t
            ? 'boolean'
            : channel.type
        if (
          (!f?.expression && output !== action.type) ||
          (m.inherit && (t !== undefined || !['scalar', 'vector2', 'vector3'].includes(channel.type))) ||
          (f?.time && (t !== undefined || !['scalar', 'vector2', 'vector3'].includes(action.type))) ||
          (t && 'threshold' in t && channel.type !== 'scalar') ||
          (f?.direction && channel.type !== 'boolean') ||
          (t && !('threshold' in t) && t.op !== 'changed' && channel.type !== 'boolean')
        )
          return failure('type', [...at, 'to'])
        if ((f?.unit ?? channel.unit) && action.unit && (f?.unit ?? channel.unit) !== action.unit)
          return failure('unit', [...at, 'to'])
        const key = c.id + '.' + m.id
        const priorRule = prior.get(key)
        const fn =
          priorRule && sameData(priorRule.mapping.transform, f) ? priorRule.transform : transformer(f)
        if (!fn) return failure('transform', [...at, 'transform'])
        if (c.active !== false)
          rules.push({
            key,
            context: c,
            mapping: m,
            action,
            channels,
            transform: fn,
            policy: m.consume ?? c.consume ?? 'matched',
          })
      }
    }
    const visiting = new Set<string>(),
      done = new Set<string>()
    function visit(name: string): string[] | undefined {
      if (visiting.has(name)) return [...visiting, name]
      if (done.has(name)) return
      visiting.add(name)
      for (const ref of conditions[name]!.contexts) {
        if (!Object.hasOwn(conditions, ref)) return [...visiting, ref]
        const cycle = visit(ref)
        if (cycle) return cycle
      }
      visiting.delete(name)
      done.add(name)
    }
    for (const c of document.contexts) {
      const cycle = visit(c.id)
      if (cycle)
        return failure(
          Object.hasOwn(conditions, cycle.at(-1)!) ? 'cycle' : 'reference',
          ['contexts', c.id, 'active'],
          { chain: cycle.join(' → ') },
        )
    }
    rules.sort(
      (a, b) =>
        compareContexts(a.context, b.context) ||
        (a.mapping.order ?? 0) - (b.mapping.order ?? 0) ||
        compareId(a.key, b.key),
    )
    for (const r of rules) {
      for (const ch of r.channels) {
        const list = (routes[ch] ??= [])
        for (const p of list)
          conflicts.push({
            channel: ch,
            first: p.key,
            second: r.key,
            tie: r.context.priority === p.context.priority,
          })
        list.push(r)
      }
    }
    return ok(
      freeze({
        document,
        catalog: structuredClone(catalog),
        conditions,
        dependencies,
        rules,
        routes,
        conflicts,
      }),
    )
  } catch {
    return failure('schema', ['document'])
  }
}
