import { rows as r, type DataValue } from 'everlight-engine/composition'
import { z } from 'zod'

export type Value = r.Value
export type Effect = r.Effect
export type Phase = 'initialize' | 'before' | 'after'
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
const named = { id }
const partSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...named, kind: z.literal('constant'), value: z.json() }),
  z.strictObject({ ...named, kind: z.literal('query'), value: r.valueSchema }),
  z.strictObject({
    ...named,
    kind: z.literal('command'),
    guard: r.valueSchema,
    effects: r.effectSchema.array(),
  }),
  z.strictObject({
    ...named,
    kind: z.literal('stage'),
    phase: z.enum(['initialize', 'before', 'after']),
    effects: r.effectSchema.array(),
  }),
  z.strictObject({ ...named, kind: z.literal('invariant'), value: r.valueSchema }),
])
export type Part = z.infer<typeof partSchema>
export interface Module {
  version: 1
  parts: Part[]
}
type Piece = Part | Module
export const moduleSchema: z.ZodType<Module> = z
  .strictObject({ version: z.literal(1), parts: partSchema.array() })
  .superRefine(({ parts }, ctx) => {
    const seen = new Set<string>()
    for (const [index, p] of parts.entries()) {
      const key = p.kind + '.' + p.id
      if (seen.has(key))
        ctx.addIssue({ code: 'custom', path: ['parts', index], message: 'Duplicate ' + key })
      seen.add(key)
    }
  })
export const constant = (id: string, value: DataValue): Part => ({ kind: 'constant', id, value })
export const query = (id: string, value: Value): Part => ({ kind: 'query', id, value })
export const command = (id: string, guard: Value, ...effects: Effect[]): Part => ({
  kind: 'command',
  id,
  guard,
  effects,
})
export const stage = (phase: Phase, id: string, ...effects: Effect[]): Part => ({
  kind: 'stage',
  phase,
  id,
  effects,
})
export const invariant = (id: string, value: Value): Part => ({ kind: 'invariant', id, value })
export function compose(...pieces: Piece[]): Module {
  return moduleSchema.parse({
    version: 1,
    parts: pieces.flatMap((p) => ('parts' in p ? moduleSchema.parse(p).parts : [p])),
  })
}
/** Retain ordering. Dropping a node uses an empty replacement list. A
 * missing target is a broken edit, never an implicit append. */
export function replace(
  source: Module,
  kind: Part['kind'],
  id: string,
  ...replacement: Piece[]
): Module {
  const parts = moduleSchema.parse(source).parts
  const index = parts.findIndex((p) => p.kind === kind && p.id === id)
  if (index < 0) throw Error('Missing ' + kind + '.' + id)
  return compose(...parts.slice(0, index), ...replacement, ...parts.slice(index + 1))
}
// The new stage inherits its anchor's clock phase. An extension can thus
// follow a named event without depending on an array index or tick order.
export function insertStage(
  source: Module,
  side: 'before' | 'after',
  anchor: string,
  id: string,
  ...effects: Effect[]
): Module {
  const parts = moduleSchema.parse(source).parts
  const index = parts.findIndex((p) => p.kind === 'stage' && p.id === anchor)
  const target = parts[index]
  if (target?.kind !== 'stage') throw Error('Missing stage.' + anchor)
  const offset = side === 'before' ? index : index + 1
  parts.splice(offset, 0, stage(target.phase, id, ...effects))
  return moduleSchema.parse({ version: 1, parts })
}
export function lower(source: Module, clock?: { interval: number; active: Value }): r.Program {
  const data: Record<string, DataValue> = {},
    views: Record<string, Value> = {},
    commands: Record<string, Effect[]> = {},
    guards: Record<string, Value> = {}
  const stages: Record<Phase, Effect[]> = { initialize: [], before: [], after: [] }
  const checks: Value[] = []
  for (const p of moduleSchema.parse(source).parts) {
    switch (p.kind) {
      case 'constant':
        data[p.id] = p.value
        break
      case 'query':
        views[p.id] = p.value
        break
      case 'command':
        commands[p.id] = p.effects
        guards[p.id] = p.guard
        break
      case 'stage':
        stages[p.phase].push(r.stage(p.id, ...p.effects))
        break
      case 'invariant':
        checks.push(p.value)
        break
    }
  }
  if (!clock && (stages.before.length || stages.after.length))
    throw Error('Scheduled stages require a clock')
  return r.programSchema.parse({
    data,
    views,
    guards,
    commands,
    initialize: stages.initialize,
    invariant: r.all(...checks),
    ...(clock && { clock: { ...clock, before: stages.before, after: stages.after } }),
  })
}

// Authoring functions only. Every result expands into ordinary public row IR.
export const state = (key: string) => r.read('state.' + key)
export const data = (key: string) => r.read('data.' + key)
export const add = (a: Value, b: Value) => r.op('add', a, b)
export const sub = (a: Value, b: Value) => r.op('sub', a, b)
export const mul = (a: Value, b: Value) => r.op('mul', a, b)
export const div = (a: Value, b: Value) => r.op('div', a, b)
export const lt = (a: Value, b: Value) => r.op('lt', a, b)
export const lte = (a: Value, b: Value) => r.op('lte', a, b)
export const length = (a: Value) => r.op('length', a)
export const concat = (a: Value, ...rest: Value[]) =>
  rest.reduce<Value>((v, b) => r.op('concat', v, b), a)
export const cases = (fallback: Value, ...pairs: [Value, Value][]) =>
  pairs.reduceRight<Value>((next, [test, value]) => r.choose(test, value, next), fallback)
export const increment = (key: string, amount: Value = 1) => r.set(key, add(state(key), amount))
export const every = (value: Value, count: number, ...effects: Effect[]) =>
  r.when(r.eq(r.op('mod', value, z.int().positive().parse(count)), 0), effects)
export const transition = (key: string, from: Value, to: Value, ...effects: Effect[]) =>
  r.when(r.eq(state(key), from), [r.set(key, to), ...effects])
export const attribute = (owner: Value, key: string) => r.op('attribute', owner, key)
export const attributeBase = (owner: Value, key: string) => r.op('attributeBase', owner, key)
/** A permanent adjustment. Both delta and optional limit operate on the base. */
export function credit(owner: Value, key: string, amount: Value, limit?: number) {
  const value = add(attributeBase(owner, key), amount)
  return r.invoke('base', owner, key, limit === undefined ? value : r.op('min', limit, value))
}
export { path, pointAt, distance, type Point } from './path.js'

// A rule author can compose engine values and effects directly, without
// embedding an evaluator or registering callbacks in the module.
export const {
  read,
  get,
  op,
  view,
  fields,
  letIn,
  eq,
  not,
  all,
  any,
  choose,
  when,
  each,
  bind,
  set,
  patch,
  insert,
  remove,
  invoke,
  capture,
  emit,
  stage: block,
} = r
export const mod = (value: Value, divisor: Value) => op('mod', value, divisor)
export const constants = (values: Record<string, DataValue>) =>
  compose(...Object.entries(values).map(([id, value]) => constant(id, value)))
export const queries = (values: Record<string, Value>) =>
  compose(...Object.entries(values).map(([id, value]) => query(id, value)))
export const checks = (values: Record<string, Value>) =>
  compose(...Object.entries(values).map(([id, value]) => invariant(id, value)))
export const project = (source: Value, as: string, columns: Record<string, Value>) =>
  r.select('map', source, as, fields(columns))
export const where = (source: Value, as: string, test: Value) => r.select('filter', source, as, test)
export const first = (source: Value, as: string, test: Value) => r.select('find', source, as, test)
export const some = (source: Value, as: string, test: Value) => r.select('some', source, as, test)
export const sorted = (source: Value, as: string, key: Value) => r.select('sort', source, as, key)
export const crosses = (previous: Value, current: Value, threshold: Value) =>
  all(lt(previous, threshold), lte(threshold, current))

/** Evaluate a complete projection once before the first write. Scalar columns
 * capture values, while selected row references keep their identity. */
export function batch(
  phase: Phase,
  id: string,
  projection: string,
  rows: Value,
  as: string,
  ...effects: Effect[]
) {
  return compose(query(projection, rows), stage(phase, id, each(view(projection), as, ...effects)))
}

/** Expand a periodic series at authoring time. Times use the caller's units. */
export function series<T extends Record<string, DataValue>>(
  count: number,
  start: number,
  step: number,
  payload: T & { at?: never },
) {
  z.int().nonnegative().parse(count)
  z.number().nonnegative().parse(start)
  z.number().nonnegative().parse(step)
  if (Object.hasOwn(payload, 'at')) throw Error('Reserved series key: at')
  const fields: T = payload
  return Array.from({ length: count }, (_, i) => ({
    at: z.number().parse(start + i * step),
    ...fields,
  }))
}

/** Consume an ordered list exactly once using a saved integer cursor.
 * The caller supplies the current time, time column and lexical names. */
export function due(
  source: Value,
  {
    cursor,
    now,
    as,
    time = 'at',
    list = 'schedule',
    item = 'entry',
  }: {
    cursor: string
    now: Value
    as: string
    time?: string
    list?: string
    item?: string
  },
  ...effects: Effect[]
): Effect[] {
  if (new Set([as, list, item]).size !== 3) throw Error('Conflicting schedule bindings')
  return [
    bind(list, source),
    each(
      where(read(list), item, lte(read(item + '.' + time), now)),
      as,
      when(eq(read(as), get(read(list), state(cursor))), [increment(cursor), ...effects]),
    ),
  ]
}

/** Synchronous host-side speculation. Never serialized into a rule.
 * Release every branch even if opening or reading another branch fails. */
export function speculate<T extends { run: { dispose(): void } }, R>(
  open: () => T,
  inspect: (fork: () => T) => R,
): R {
  const copies: T[] = []
  try {
    return inspect(() => {
      const next = open()
      copies.push(next)
      return next
    })
  } finally {
    for (const copy of copies.reverse()) copy.run.dispose()
  }
}
