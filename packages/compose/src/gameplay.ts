import { attributeSet } from 'everlight-engine/gameplay'
import * as c from './module.js'
import type { rows } from 'everlight-engine/composition'
type Value = rows.Value
type Effect = rows.Effect

type Columns<K extends string> = Record<K, Value>
function columns<K extends string>(keys: K[], expression: (key: K) => Value) {
  return Object.fromEntries(keys.map((k) => [k, expression(k)])) as Columns<K>
}

/** Derive names at authoring time. No schema or function enters the program. */
export function refs<K extends string>(schema: { shape: Record<K, unknown> }, name: string) {
  return columns(Object.keys(schema.shape) as K[], (k) => c.read(name + '.' + k))
}

type Spec = Omit<Parameters<typeof attributeSet>[1], 'id'>
export function attributes<K extends string>(name: string, specs: Record<K, number | Spec>) {
  const keys = Object.keys(specs) as K[]
  const definition = attributeSet(
    name,
    ...keys.map((id) => {
      const spec: number | Spec = specs[id]
      return typeof spec === 'number' ? { id, base: spec } : { id, ...spec }
    }),
  )
  function write(owner: Value, values: Partial<Columns<K>>) {
    return (Object.keys(values) as K[]).map((k) => {
      if (!Object.hasOwn(specs, k)) throw Error('Unknown attribute ' + k)
      return c.invoke('base', owner, k, values[k]!)
    })
  }
  return {
    definition,
    write,
    at: (owner: Value) => columns(keys, (k) => c.attribute(owner, k)),
    credit: (owner: Value, key: K, delta: Value, limit?: number) => c.credit(owner, key, delta, limit),
    spawn: (as: string, initial: Partial<Columns<K>> = {}) => [
      c.capture(as, 'spawn', name),
      ...write(c.read(as), initial),
    ],
  }
}

export function activation(owner: Value, grant: Value, target: Value = null) {
  const plan = c.op('activation', owner, grant, target)
  const price = (key: string, source = plan) =>
    c.letIn('cost', c.get(source, 'payment', 'base', key), c.choose(c.read('cost'), c.read('cost'), 0))
  const failure = (code: string) =>
    c.some(c.read('check.failures'), 'failure', c.eq(c.read('failure.code'), code))
  return {
    plan,
    price: (key: string) => price(key),
    denial: (
      fallback: Value,
      reasons: Record<string, Value | ((cost: (key: string) => Value) => Value)> = {},
    ) =>
      c.letIn(
        'check',
        plan,
        c.cases(
          null,
          ...Object.entries(reasons).map(([code, reason]): [Value, Value] => [
            failure(code),
            typeof reason === 'function' ? reason((key) => price(key, c.read('check'))) : reason,
          ]),
          [c.not(c.read('check.allowed')), fallback],
        ),
      ),
    cooldown: c.letIn(
      'lock',
      c.get(c.op('cooldown', owner, grant), 0),
      c.choose(c.read('lock'), c.read('lock.remaining'), 0),
    ),
    cast: (options: Value = null) => c.invoke('activate', owner, grant, target, options),
  }
}

/** The parse port validates without coercion. Both paths inspect the same raw
 * input. Only a successful validation allows the action-specific views to run. */
export function decision(
  id: string,
  spec: {
    parsed: Value
    price: Value
    reason: Value
    invalid: Value
    names?: { price: string; reason: string; quote: string }
  },
  ...effects: Effect[]
) {
  const { price, reason, quote } = spec.names ?? { price: 'price', reason: 'reason', quote: 'quote' }
  const command = c.read('command')
  return c.compose(
    c.query(price, spec.price),
    c.query(reason, spec.reason),
    c.query(
      quote,
      c.letIn(
        'command',
        spec.parsed,
        c.choose(
          command,
          c.fields({ command, price: c.view(price, command), reason: c.view(reason, command) }),
          c.fields({ command, price: 0, reason: spec.invalid }),
        ),
      ),
    ),
    c.command(id, c.all(spec.parsed, c.eq(c.view(reason, c.read('input')), null)), ...effects),
  )
}

type Rule = (row: Value) => Value
/** A directed relation. Removal is keyed by source and tag and intentionally
 * does not retest membership after the source's properties have changed. */
export function effectRelation(spec: {
  sources: Value
  targets: Value
  source: Rule
  target: Rule
  matches: (source: Value, target: Value) => Value
  effect: Rule
  tag: string
  id?: Rule
  as: string
}) {
  const { sources, targets, source, target, matches, effect, tag, as } = spec
  const id = spec.id ?? ((row: Value) => c.get(row, 'id'))
  const other = c.read(as)
  const incoming = (row: Value) =>
    c.where(sources, as, c.all(source(other), target(row), matches(other, row)))
  const apply = (from: Value, to: Value) => c.invoke('apply', id(to), effect(from), id(from))
  return {
    incoming,
    receive: (row: Value) => c.each(incoming(row), as, apply(other, row)),
    attach: (row: Value) =>
      c.when(source(row), [
        c.each(targets, as, c.when(c.all(target(other), matches(row, other)), [apply(row, other)])),
      ]),
    detach: (row: Value) =>
      c.when(source(row), [
        c.each(targets, as, c.when(target(other), [c.invoke('retract', id(other), id(row), tag)])),
      ]),
  }
}

/** GAS positions on an XZ plane. */
export const xz = (point: Value) =>
  c.letIn('point', point, c.op('array', c.read('point.x'), 0, c.read('point.y')))
export function selection(
  rows: Value,
  as: string,
  body: {
    actor: Value
    side: Value
    center: Value
    radius: Value
    priority?: Value
  },
  defaults: Record<string, Value>,
) {
  const bodies = c.project(rows, as, { row: c.read(as), ...body })
  return {
    using: (name: string, build: (select: (query: Record<string, Value>) => Value) => Value) =>
      c.letIn(
        name,
        bodies,
        build((query) => c.op('targets', c.read(name), c.fields({ ...defaults, ...query }))),
      ),
  }
}

/** Exhaustive ownership for tables with disjoint, registered ids. */
export function ownership(fixed: Value, ...tables: Value[]) {
  const reserved = (table: Value) =>
    c.some(table, 'row', c.some(fixed, 'name', c.eq(c.read('row.id'), c.op('actorId', c.read('name')))))
  return c.all(
    c.eq(
      c.op('ownerCount'),
      tables.reduce<Value>((n, t) => c.add(n, c.length(t)), c.length(fixed)),
    ),
    c.not(c.any(...tables.map(reserved))),
  )
}
