import { assembleGame, conflict, mergeDefinitions, placementInputs, replaceById } from './assembly.js'
import { withParts, type ResultPart } from './parts.js'
import { seconds } from '../chrono/units.js'
import { checkTree, sameData } from '../declarations.js'
import type { CommandInput } from './argument.js'
import type { ErrorSelector, SourcePath } from '../result.js'
import type { z } from 'zod'
import {
  entitySchema,
  gameSchema,
  probability,
  type Component,
  type Count,
  type NumericType,
  type ValueType,
  type Values,
  type Layer,
  type Condition,
  type Effect,
  type ErrorDetail,
  type Reason,
  type Boost,
  type EffectPolicy,
  policySchema,
  type Handler,
  type Entity,
  type Expression,
  type Local,
  type Random,
  type Game,
  type Probability,
  type Ref,
  type Rule,
  type Seconds,
  type System,
  type Query,
  type Trigger,
  type ChangeTrigger,
  type FrequencyTrigger,
  type GameInput,
  type EventField,
  type EventValue,
  type Bounds,
  type Relation,
  type RelationType,
  type Location,
} from './schema.js'

export type Part<T> = T | readonly T[]
type Member<T> = T extends readonly (infer U)[] ? U : T

/** A group does not introduce scope. Flattening keeps order and identity. */
export function compose<const T extends readonly unknown[]>(...parts: T): readonly Member<T[number]>[] {
  return Object.freeze(parts.flat()) as readonly Member<T[number]>[]
}
export const empty = () => compose()

/** Source paths are local to one output fragment, before query expansion,
 * replacements and controllers alter the final entity or system index.
 * The returned path is relative to the authored options. The standard
 * library supplies a detached, frozen copy for variable-length expansions. */
export type FeatureSource = {
  readonly sourcePath?: (path: SourcePath, part: number, options?: unknown) => SourcePath | undefined
}

/** Extensions expand to the same data as built-ins. The factory stays in the authoring process. */
export function defineFeature<S extends z.ZodType, Output>(
  schema: S,
  expand: (config: z.output<S>) => Output,
  { sourcePath }: FeatureSource = {},
) {
  const declaration = schema.transform(expand)
  return Object.assign((options: z.input<S>) => declaration.parse(options), {
    schema,
    declaration,
    ...(sourcePath && { sourcePath }),
  })
}

export { seconds, minutes, hours, milliseconds, microseconds, duration } from '../chrono/units.js'
export const P = (fraction: number) => probability.parse(fraction)
export const percent = (value: number) => P(value / 100)
export function ref(id: string, component: string, ...path: string[]): Ref & { entity: string }
export function ref(id: string, component?: string | readonly string[]): Ref
export function ref(id: string, component?: string | readonly string[], ...path: string[]): Ref {
  return typeof component === 'string'
    ? { kind: 'ref', entity: id, component, ...(path.length && { path }) }
    : { kind: 'ref', component: id, ...(component?.length && { path: [...component] }) }
}
export const relation = (
  id: string | RelationType,
  to: string,
  fields?: Relation['fields'],
): Relation => ({
  kind: 'relation',
  id: typeof id === 'string' ? id : id.id,
  to,
  ...(fields && { fields }),
})
export const relationType = (
  id: string,
  from: string[],
  to: string[],
  options: Omit<RelationType, 'kind' | 'id' | 'from' | 'to'> = {},
): RelationType => ({ kind: 'relationType', id, from, to, ...options })
export const catalog = (data: NonNullable<Game['catalog']>): Game => ({
  version: 1,
  entities: [],
  systems: [],
  catalog: data,
})
export const count = (
  relation: string | RelationType,
  options: Omit<Count, 'kind' | 'relation'> = {},
): Count => ({
  kind: 'count',
  relation: typeof relation === 'string' ? relation : relation.id,
  ...options,
})
export const related = (relation: string, component: string, ...path: string[]): Location => ({
  kind: 'related',
  relation,
  component,
  ...(path.length && { path }),
})
const target = (value: Location | string) => (typeof value === 'string' ? ref(value) : value)
export const payload = (field?: string | EventField): Expression =>
  field === undefined
    ? { kind: 'payload' }
    : { kind: 'payload', field: typeof field === 'string' ? field : field.id }
/** Read the nearest enclosing withValue of this name. */
export const local = (id: string): Local => ({ kind: 'local', id })
/** Read a numeric detail of the error caught by the innermost onError.
 * A fallback is evaluated only when this specific detail is absent. */
export const reported = (id: string, fallback?: Expression): Expression => ({
  kind: 'reported',
  id,
  ...(fallback !== undefined && { fallback }),
})
/** Elapsed seconds on the simulation clock, sampled by the enclosing rule. */
export const gameTime = (): Expression => ({ kind: 'gameTime' })
/** Integer microseconds, including instants with the same floating-point seconds. */
export const gameTick = (): Expression => ({ kind: 'gameTick' })
export const sine = (period: Seconds, phase = 0): Expression => ({ kind: 'sine', period, phase })
function binary(kind: 'add' | 'multiply' | 'divide' | 'min' | 'max') {
  return (left: Expression, right: Expression): Expression => ({ kind, left, right })
}
export const add = binary('add')
export const multiply = binary('multiply')
export const divide = binary('divide')
export const minimum = binary('min')
export const maximum = binary('max')

function compare(kind: 'above' | 'below' | 'equals') {
  return (left: Expression, right: Expression): Condition => ({ kind, left, right })
}
export const above = compare('above')
export const below = compare('below')
export const equals = compare('equals')
export const and = (...conditions: Part<Condition>[]): Condition => ({
  kind: 'and',
  conditions: conditions.flat(),
})
export const or = (...conditions: Part<Condition>[]): Condition => ({
  kind: 'or',
  conditions: conditions.flat(),
})
export const not = (condition: Condition): Condition => ({ kind: 'not', condition })
export const atLeast = (value: Expression, min: Expression) => not(below(value, min))
export const between = (value: Expression, min: Expression, max: Expression) =>
  and(atLeast(value, min), not(above(value, max)))
export const field = (id: string, input: CommandInput): EventField => ({ kind: 'field', id, input })
export function event(
  name: string,
  label?: string | Part<EventField>,
  ...more: Part<EventField>[]
): Extract<Trigger, { kind: 'event' }> {
  const fields = (label === undefined || typeof label === 'string' ? more : [label, ...more]).flat()
  return {
    kind: 'event',
    name,
    ...(typeof label === 'string' && { label }),
    ...(fields.length && { fields }),
  }
}
/** Require an explicit entity or a resolved contact before running any recipient. */
export const targeted = (trigger: ReturnType<typeof event>) => ({
  ...trigger,
  target: 'required' as const,
})
export function cue(at: Seconds, event: string, value: EventValue = 1, entity?: string): GameInput {
  return entity === undefined ? { at, event, value } : { at, event, value, entity }
}
export const at = (time: Seconds): Trigger => ({ kind: 'at', time })
export const every = (period: Seconds): Trigger => ({ kind: 'every', period })
/** One wake-up at the absolute microsecond in a discrete column. A new
 * value replaces it. Current or earlier instants leave the rule idle. */
export const deadline = (tick: Location): Trigger => ({ kind: 'deadline', tick })
/** Compare a discrete column before and after one propagation wave.
 * Use payload('before') and payload('after') inside the receiving rule. */
export const changed = (source: Location): ChangeTrigger => ({
  kind: 'changed',
  source,
  direction: 'any',
})
export const increased = (source: Location): ChangeTrigger => ({
  kind: 'changed',
  source,
  direction: 'increase',
})
export const decreased = (source: Location): ChangeTrigger => ({
  kind: 'changed',
  source,
  direction: 'decrease',
})
/** Evenly space the occurrences inside each window, including its end. */
export const frequency = (count: number, window: Seconds = seconds(1)): FrequencyTrigger => ({
  kind: 'frequency',
  count,
  window,
})
export const when = (trigger: Trigger, ...effects: Part<Effect>[]): Rule => ({
  kind: 'when',
  trigger,
  effects: effects.flat(),
})
export const chance = (probability: Probability, ...effects: Part<Effect>[]): Effect => ({
  kind: 'chance',
  probability,
  effects: effects.flat(),
})
export const guard = (condition: Condition, ...effects: Part<Effect>[]): Effect => ({
  kind: 'guard',
  condition,
  effects: effects.flat(),
})
export const wait = (duration: Seconds): Effect => ({ kind: 'wait', duration })
/** Values are ordinary expressions, read only on the error path. */
export const detail = (id: string, value: Expression): ErrorDetail => ({ id, value })
export const reason = (code: string, ...parts: Part<ErrorDetail>[]): Reason => {
  const details = parts.flat()
  return details.length ? { code, details } : { code }
}
const explanation = (why: string | Reason): Reason =>
  typeof why === 'string'
    ? { code: why }
    : { code: why.code, ...(why.details !== undefined && { details: why.details }) }
export const ensure = (condition: Condition, why: string | Reason): Effect => ({
  kind: 'ensure',
  condition,
  ...explanation(why),
})
export const reject = (why: string | Reason): Effect => ({ kind: 'reject', ...explanation(why) })
export const fail = (why: string | Reason): Effect => ({ kind: 'fail', ...explanation(why) })
/** The value of the branch that applies. The other one is not evaluated. */
export const choose = (condition: Condition, value: Expression, otherwise: Expression): Expression => ({
  kind: 'choose',
  condition,
  value,
  otherwise,
})
/** One value in [min, max), drawn when withValue is entered. */
export const randomBetween = (min: Expression, max: Expression): Random => ({ kind: 'random', min, max })
/** One whole number from min to max, both included. */
export const randomInteger = (min: Expression, max: Expression): Random => ({
  kind: 'random',
  min,
  max,
  integer: true,
})
/** Evaluate in the enclosing scope once per entry, before preparing the child effects. */
export const withValue = (
  name: string | Local,
  value: Expression | Random,
  ...effects: Part<Effect>[]
): Effect => ({
  kind: 'withValue',
  id: typeof name === 'string' ? name : name.id,
  value,
  effects: effects.flat(),
})
export const atomic = (...effects: Part<Effect>[]): Effect => ({
  kind: 'atomic',
  effects: effects.flat(),
})
export const onError = (match: string | ErrorSelector, ...effects: Part<Effect>[]): Handler => ({
  ...(typeof match === 'string'
    ? { code: match }
    : { code: match.code, ...(match.kind !== undefined && { kind: match.kind }) }),
  effects: effects.flat(),
})
export const recover = (body: Part<Effect>, ...handlers: Part<Handler>[]): Effect => ({
  kind: 'recover',
  effects: [body].flat(),
  handlers: handlers.flat(),
})
export const sequence = (...effects: Part<Effect>[]): Effect => ({
  kind: 'sequence',
  effects: effects.flat(),
})
export const parallel = (...effects: Part<Effect>[]): Effect => ({
  kind: 'parallel',
  effects: effects.flat(),
})
export const after = (duration: Seconds, ...effects: Part<Effect>[]): Effect =>
  sequence(wait(duration), parallel(...effects))
export const set = (id: string | Location, value: Expression): Effect => ({
  kind: 'set',
  target: target(id),
  value,
})
export const increment = (id: string | Location, value: Expression): Effect => ({
  kind: 'increment',
  target: target(id),
  value,
})
export const boost = (
  id: string | Location,
  value: Expression,
  duration: Seconds,
  curve: 'hold' | 'pulse' = 'hold',
): Boost => ({ kind: 'boost', target: target(id), value, duration, curve })
type PolicyPart = EffectPolicy['mode'] | { kind: 'owner'; owner: EffectPolicy['owner'] }
export const stack = (limit: number) => ({ kind: 'stack' as const, limit })
export const refresh = () => ({ kind: 'refresh' as const })
export const replace = () => ({ kind: 'replace' as const })
export const ownedBy = (owner: EffectPolicy['owner']) => ({ kind: 'owner' as const, owner })
export function effect(id: string, base: Boost, ...options: Part<PolicyPart>[]): Boost {
  const policy: EffectPolicy = {
    id,
    mode: base.policy?.mode ?? replace(),
    owner: base.policy?.owner ?? 'source',
  }
  const seen = new Set<string>()
  for (const option of options.flat()) {
    const key = option.kind === 'owner' ? 'owner' : 'mode'
    if (seen.has(key)) throw new Error('중복된 효과 정책 · ' + key)
    seen.add(key)
    if (option.kind === 'owner') policy.owner = option.owner
    else policy.mode = option
  }
  return { ...base, policy: policySchema.parse(policy) }
}
export const immuneWhen = (condition: Condition, ...effects: Part<Effect>[]) =>
  sequence(ensure(not(condition), 'effect.immune'), parallel(...effects))
export const cancel = (slot: string | Location, id: string): Effect => ({
  kind: 'cancel',
  target: target(slot),
  id,
})
export const dispel = (slot: string | Location, id: string): Effect => ({
  kind: 'dispel',
  target: target(slot),
  id,
})
/** Output to the host, never fed back into the event queue implicitly. */
export const emit = (name: string, value: Expression = 1): Effect => ({ kind: 'emit', name, value })

export const bounds = (min: number, max: number): Bounds => ({ min, max })
export function component(
  id: string,
  initial: number,
  bounds?: Bounds,
): Extract<Component, { kind: 'component' }>
export function component(id: string, schema: ValueType): Extract<Component, { kind: 'data' }>
export function component(id: string, initial: number | ValueType, bounds?: Bounds): Component {
  if (typeof initial === 'number') return { kind: 'component', id, initial, ...(bounds && { bounds }) }
  return { kind: 'data', id, schema: initial }
}
export const values = (component: Component | string, value: Values['value']): Values => ({
  kind: 'values',
  component: typeof component === 'string' ? component : component.id,
  value,
})
export const derive = (id: string, value: Expression): Component => ({ kind: 'derive', id, value })
export const override = <T extends { id: string } | Partial<NumericType> | Values>(item: T) => ({
  kind: 'override' as const,
  item,
})
/** A stable name lets a variant replace a rule without reordering effects or
 * changing its random stream when another rule is inserted ahead of it. */
export const rule = (id: string, body: Rule, access?: Rule['access']) => ({
  ...body,
  id,
  ...(access && { access }),
})
type NamedRule = ReturnType<typeof rule>
type EntityMember =
  Component | Relation | Rule | ReturnType<typeof override<Component | Relation | NamedRule | Values>>
export type EntityPart = Entity | EntityMember | Values

export function entity(id: string, ...parts: Part<EntityPart>[]): Entity {
  const components = new Map<string, Component>()
  const relations: Relation[] = []
  const rules: Rule[] = []
  const inherited = new Set<string>()
  const bases: string[] = []
  const templates: Record<string, Layer> = {}
  const inputs = placementInputs()
  function add(part: EntityMember, index: number, nested?: (string | number)[]) {
    if (part.kind === 'when') {
      if (part.id && rules.some((rule) => rule.id === part.id))
        conflict('duplicate', 'rules', part.id, index, id, nested)
      rules.push(part)
    } else {
      const replace = part.kind === 'override'
      const item = replace ? part.item : part
      if (item.kind === 'values') return inputs.add(item, ['parts', index, 'item', 'value'], true)
      if (item.kind === 'when') return replaceById(rules, item, 'rules', index, id)
      if (item.kind === 'relation') {
        if (replace) replaceById(relations, item, 'relations', index, id)
        else {
          if (relations.some((link) => link.id === item.id && link.to === item.to))
            conflict('duplicate', 'relations', item.id, index, id, nested)
          relations.push(item)
        }
        return
      }
      if (replace !== components.has(item.id))
        conflict(replace ? 'missing' : 'duplicate', 'components', item.id, index, id, nested)
      components.set(item.id, item)
    }
  }
  for (const [index, part] of parts.flat().entries()) {
    if (part.kind === 'values') inputs.add(part, ['parts', index, 'value'])
    else if (part.kind !== 'entity') add(part, index)
    else {
      checkTree(part)
      const template = entitySchema.parse(part)
      if (template.templates)
        mergeDefinitions(templates, template.templates, ['parts', index, 'templates'])
      if (id === template.id) {
        bases.push(...(template.bases ?? []))
        for (const [component, value] of Object.entries(template.values ?? {}))
          inputs.add(values(component, value), ['parts', index, 'values', component])
      } else {
        bases.push(template.id)
        mergeDefinitions(
          templates,
          {
            [template.id]: {
              components: template.components
                .filter(
                  (item) =>
                    item.kind === 'data' &&
                    !Object.values(template.templates ?? {}).some((layer) =>
                      layer.components.includes(item.id),
                    ),
                )
                .map((item) => item.id),
              ...(template.bases && { bases: template.bases }),
              ...(template.values && { values: template.values }),
            },
          },
          ['parts', index],
        )
      }
      template.components.forEach((item, i) => {
        if (item.kind === 'data') {
          if (inherited.has(item.id) && sameData(components.get(item.id), item)) return
          inherited.add(item.id)
        }
        add(item, index, ['components', i])
      })
      template.relations?.forEach((item, i) => add(item, index, ['relations', i]))
      template.rules.forEach((item, i) => add(item, index, ['rules', i]))
    }
  }
  return {
    kind: 'entity',
    id,
    components: [...components.values()],
    ...(bases.length && { bases, templates }),
    ...inputs.resolve(),
    rules,
    ...(relations.length && { relations }),
  }
}
export const matching = (...components: string[]) => components
export const system = (id: string, query: string[], ...rules: Part<Rule>[]): System => ({
  kind: 'system',
  id,
  query,
  rules: rules.flat(),
})

export const query = (
  id: string,
  requires: string[],
  options: Omit<Query, 'kind' | 'id' | 'requires'> = {},
): Query => ({ kind: 'query', id, requires, ...options })
export function refine(
  source: Query,
  id: string,
  requires: string[],
  options: Omit<Query, 'kind' | 'id' | 'requires'> = {},
): Query {
  const result = { ...source, ...options, id, requires: [...new Set([...source.requires, ...requires])] }
  if (source.where && options.where) result.where = and(source.where, options.where)
  if (source.include && options.include)
    result.include = [...new Set([...source.include, ...options.include])]
  return result
}
export type GamePart =
  Entity | System | Query | RelationType | Game | ReturnType<typeof override<Entity | System>>
export function game(...parts: Part<GamePart>[]): Game {
  return assembleGame(parts.flat())
}
export const entityResult = (id: string, ...parts: ResultPart<EntityPart>[]) =>
  withParts(parts, (items) => entitySchema.parse(entity(id, items)))
export const systemResult = (id: string, query: string[], ...parts: ResultPart<Rule>[]) =>
  withParts(parts, (items) => {
    checkTree(query)
    return gameSchema.shape.systems.element.parse(system(id, query, items))
  })
export const gameResult = (...parts: ResultPart<GamePart>[]) => withParts(parts, assembleGame, 'game')
