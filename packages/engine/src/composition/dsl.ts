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

/** Join parts and lists of parts into one flat list. A group does not introduce scope. Flattening
 * keeps order and identity. */
export function compose<const T extends readonly unknown[]>(...parts: T): readonly Member<T[number]>[] {
  return Object.freeze(parts.flat()) as readonly Member<T[number]>[]
}
/** No parts. The identity of compose. */
export const empty = () => compose()

/** Source paths are local to one output fragment, before query expansion,
 * replacements and controllers alter the final entity or system index.
 * The returned path is relative to the authored options. The standard
 * library supplies a detached, frozen copy for variable-length expansions. */
export type FeatureSource = {
  readonly sourcePath?: (path: SourcePath, part: number, options?: unknown) => SourcePath | undefined
}

/** Define a reusable game feature that checks its options and expands them into parts. Extensions
 * expand to the same data as built-ins. The factory stays in the authoring process. */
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
/** A probability given as a fraction from 0 to 1. */
export const P = (fraction: number) => probability.parse(fraction)
/** A probability given as a percentage from 0 to 100. */
export const percent = (value: number) => P(value / 100)
/** Read or target a component. A single name means the entity the rule runs on. An entity id
 * before the component names a specific entity. */
export function ref(id: string, component: string, ...path: string[]): Ref & { entity: string }
export function ref(id: string, component?: string | readonly string[]): Ref
export function ref(id: string, component?: string | readonly string[], ...path: string[]): Ref {
  return typeof component === 'string'
    ? { kind: 'ref', entity: id, component, ...(path.length && { path }) }
    : { kind: 'ref', component: id, ...(component?.length && { path: [...component] }) }
}
/** Link this entity to another by a named relation. Read across it with related. Fields hold
 * data of the link itself. */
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
/** Declare which components each side of a relation needs, how many links are allowed and what
 * deletion does. */
export const relationType = (
  id: string,
  from: string[],
  to: string[],
  options: Omit<RelationType, 'kind' | 'id' | 'from' | 'to'> = {},
): RelationType => ({ kind: 'relationType', id, from, to, ...options })
/** Attach catalog data to a game as a part. */
export const catalog = (data: NonNullable<Game['catalog']>): Game => ({
  version: 1,
  entities: [],
  systems: [],
  catalog: data,
})
/** The number of relation links of an entity, optionally filtered by link fields. */
export const count = (
  relation: string | RelationType,
  options: Omit<Count, 'kind' | 'relation'> = {},
): Count => ({
  kind: 'count',
  relation: typeof relation === 'string' ? relation : relation.id,
  ...options,
})
/** Read or target a component of a linked entity, such as the wielder of a weapon. The relation
 * leads from the entity the rule runs on. */
export const related = (relation: string, component: string, ...path: string[]): Location => ({
  kind: 'related',
  relation,
  component,
  ...(path.length && { path }),
})
const target = (value: Location | string) => (typeof value === 'string' ? ref(value) : value)
/** The value carried by the event that started the rule. A field name reads one value of an
 * event with fields. Effects delayed by wait or after still read the original value. */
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
/** The simulation clock in integer microseconds, including instants with the same
 * floating-point seconds. Store it and compare it later to build a cooldown. */
export const gameTick = (): Expression => ({ kind: 'gameTick' })
/** A sine wave between -1 and 1 over simulation time. The period is in seconds and the phase in
 * radians. */
export const sine = (period: Seconds, phase = 0): Expression => ({ kind: 'sine', period, phase })
function binary(kind: 'add' | 'multiply' | 'divide' | 'min' | 'max') {
  return (left: Expression, right: Expression): Expression => ({ kind, left, right })
}
/** Sum of two expressions. */
export const add = binary('add')
/** Product of two expressions. */
export const multiply = binary('multiply')
/** Quotient of two expressions. Dividing by zero fails with math.divideByZero, so guard it with
 * choose. */
export const divide = binary('divide')
/** The smaller of two expressions. Use it to cap a value. */
export const minimum = binary('min')
/** The larger of two expressions. Use it to keep a value above a floor. */
export const maximum = binary('max')

function compare(kind: 'above' | 'below' | 'equals') {
  return (left: Expression, right: Expression): Condition => ({ kind, left, right })
}
/** True when left is greater than right, and as the trigger of when fires once on crossing
 * above. It does not fire again until the value has come back, nor for a value that starts
 * there. */
export const above = compare('above')
/** True when left is less than right, and as the trigger of when fires once on crossing below.
 * It does not fire again until the value has come back, nor for a value that starts there. */
export const below = compare('below')
/** True when both numbers are equal, and as the trigger of when fires once on becoming equal. */
export const equals = compare('equals')
/** True when every condition holds. */
export const and = (...conditions: Part<Condition>[]): Condition => ({
  kind: 'and',
  conditions: conditions.flat(),
})
/** True when any condition holds. */
export const or = (...conditions: Part<Condition>[]): Condition => ({
  kind: 'or',
  conditions: conditions.flat(),
})
/** True when the condition does not hold. */
export const not = (condition: Condition): Condition => ({ kind: 'not', condition })
/** True when value is greater than or equal to min. */
export const atLeast = (value: Expression, min: Expression) => not(below(value, min))
/** True when value is from min to max, both included. */
export const between = (value: Expression, min: Expression, max: Expression) =>
  and(atLeast(value, min), not(above(value, max)))
/** Declare a named numeric value of an event with its allowed input range. Read it with
 * payload(name). */
export const field = (id: string, input: CommandInput): EventField => ({ kind: 'field', id, input })
/** A trigger that runs the rule when the host sends an event of this name. Read the sent value
 * with payload. */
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
/** Make an event trigger require a target entity. Require an explicit entity or a resolved contact
 * before running any recipient. */
export const targeted = (trigger: ReturnType<typeof event>) => ({
  ...trigger,
  target: 'required' as const,
})
/** An input scheduled at an absolute time, as if the host had sent the event then. */
export function cue(at: Seconds, event: string, value: EventValue = 1, entity?: string): GameInput {
  return entity === undefined ? { at, event, value } : { at, event, value, entity }
}
/** A trigger that runs the rule once at an absolute time. */
export const at = (time: Seconds): Trigger => ({ kind: 'at', time })
/** A trigger that repeats the rule at a fixed interval. The first run comes after one period. */
export const every = (period: Seconds): Trigger => ({ kind: 'every', period })
/** A trigger that runs the rule at the time stored in a component. One wake-up at the absolute
 * microsecond in a discrete column. A new value replaces it. Current or earlier instants leave
 * the rule idle. */
export const deadline = (tick: Location): Trigger => ({ kind: 'deadline', tick })
/** A trigger that runs the rule when a component value changes. Compare a discrete column before
 * and after one propagation wave. Use payload('before') and payload('after') inside the receiving
 * rule. */
export const changed = (source: Location): ChangeTrigger => ({
  kind: 'changed',
  source,
  direction: 'any',
})
/** Like changed, but only when the value went up. */
export const increased = (source: Location): ChangeTrigger => ({
  kind: 'changed',
  source,
  direction: 'increase',
})
/** Like changed, but only when the value went down, such as health lost to damage. */
export const decreased = (source: Location): ChangeTrigger => ({
  kind: 'changed',
  source,
  direction: 'decrease',
})
/** A trigger that runs the rule a number of times in every window. Evenly space the occurrences
 * inside each window, including its end. */
export const frequency = (count: number, window: Seconds = seconds(1)): FrequencyTrigger => ({
  kind: 'frequency',
  count,
  window,
})
/** A rule that runs the effects when the trigger fires. The trigger is an event, a time, a
 * change or a condition that turns true. Effects listed together read the same state. Use
 * sequence when one must see the result of another. */
export const when = (trigger: Trigger, ...effects: Part<Effect>[]): Rule => ({
  kind: 'when',
  trigger,
  effects: effects.flat(),
})
/** Run the effects with the given probability. The draw is seeded, so a replay repeats it. To
 * pick one of several outcomes use weighted. */
export const chance = (probability: Probability, ...effects: Part<Effect>[]): Effect => ({
  kind: 'chance',
  probability,
  effects: effects.flat(),
})
/** Run the effects only if the condition holds now, otherwise skip them silently. For if-else
 * use match, and to refuse the action use ensure. */
export const guard = (condition: Condition, ...effects: Part<Effect>[]): Effect => ({
  kind: 'guard',
  condition,
  effects: effects.flat(),
})
/** Pause the enclosing sequence for simulation time while other rules keep running. Not allowed
 * inside atomic. */
export const wait = (duration: Seconds): Effect => ({ kind: 'wait', duration })
/** A named number to attach to a reason. Values are ordinary expressions, read only on the error
 * path. */
export const detail = (id: string, value: Expression): ErrorDetail => ({ id, value })
/** An error code with numeric details for ensure, reject or fail. */
export const reason = (code: string, ...parts: Part<ErrorDetail>[]): Reason => {
  const details = parts.flat()
  return details.length ? { code, details } : { code }
}
const explanation = (why: string | Reason): Reason =>
  typeof why === 'string'
    ? { code: why }
    : { code: why.code, ...(why.details !== undefined && { details: why.details }) }
/** Reject the action with an error code unless the condition holds. The host receives the
 * rejection and recover can handle it. Put it in atomic to undo earlier effects. */
export const ensure = (condition: Condition, why: string | Reason): Effect => ({
  kind: 'ensure',
  condition,
  ...explanation(why),
})
/** Refuse the action by game rule with an error code. Use ensure to do it on a condition. */
export const reject = (why: string | Reason): Effect => ({ kind: 'reject', ...explanation(why) })
/** Report a failed operation with an error code. Use reject when a game rule refuses the action. */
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
/** Name a value or random draw for the effects that follow. Evaluate in the enclosing scope once
 * per entry, before preparing the child effects. */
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
/** Apply all effects or none. If one fails, writes and outputs are rolled back. It cannot
 * contain wait, boost, cancel, dispel or random draws. Place those outside it. */
export const atomic = (...effects: Part<Effect>[]): Effect => ({
  kind: 'atomic',
  effects: effects.flat(),
})
/** A handler for recover. Run the effects when the error code matches, optionally by kind too. */
export const onError = (match: string | ErrorSelector, ...effects: Part<Effect>[]): Handler => ({
  ...(typeof match === 'string'
    ? { code: match }
    : { code: match.code, ...(match.kind !== undefined && { kind: match.kind }) }),
  effects: effects.flat(),
})
/** Run the body and, if it fails, the first handler whose code matches. The rule then
 * continues. Without a match the error reaches the caller. Wrap the body in atomic to undo its
 * earlier steps first. */
export const recover = (body: Part<Effect>, ...handlers: Part<Handler>[]): Effect => ({
  kind: 'recover',
  effects: [body].flat(),
  handlers: handlers.flat(),
})
/** Run effects one after another. Each step sees the committed result of the previous one, and
 * wait delays the steps after it. Steps already done remain if a later one fails. */
export const sequence = (...effects: Part<Effect>[]): Effect => ({
  kind: 'sequence',
  effects: effects.flat(),
})
/** Start effects at the same instant from the same state. The next step of a sequence begins
 * after every branch has finished waiting. */
export const parallel = (...effects: Part<Effect>[]): Effect => ({
  kind: 'parallel',
  effects: effects.flat(),
})
/** Run the effects once after a delay. The payload of the original event stays readable. */
export const after = (duration: Seconds, ...effects: Part<Effect>[]): Effect =>
  sequence(wait(duration), parallel(...effects))
/** Replace the base value of a component. Active boosts are still added on top. */
export const set = (id: string | Location, value: Expression): Effect => ({
  kind: 'set',
  target: target(id),
  value,
})
/** Add to the base value of a component. Use a negative value to decrease it. The change is
 * permanent, unlike boost, and respects the bounds of the component. */
export const increment = (id: string | Location, value: Expression): Effect => ({
  kind: 'increment',
  target: target(id),
  value,
})
/** Add a temporary amount to a component and remove it when the duration ends. Boosts add up
 * and expire separately. Wrap it in effect to name it and limit how it stacks. The pulse curve
 * rises and falls smoothly. */
export const boost = (
  id: string | Location,
  value: Expression,
  duration: Seconds,
  curve: 'hold' | 'pulse' = 'hold',
): Boost => ({ kind: 'boost', target: target(id), value, duration, curve })
type PolicyPart = EffectPolicy['mode'] | { kind: 'owner'; owner: EffectPolicy['owner'] }
/** Let an effect keep up to limit layers that expire separately, replacing the oldest when full. */
export const stack = (limit: number) => ({ kind: 'stack' as const, limit })
/** Let an effect applied again restart its duration and keep its existing strength. */
export const refresh = () => ({ kind: 'refresh' as const })
/** Let an effect applied again replace the existing layer. This is the default of effect. */
export const replace = () => ({ kind: 'replace' as const })
/** Choose who owns the layers of an effect. A source owner is the entity that applied it. A
 * target owner keeps the layer when the source disappears. */
export const ownedBy = (owner: EffectPolicy['owner']) => ({ kind: 'owner' as const, owner })
/** Name a boost as a buff or debuff and choose what happens when it is applied again. Combine
 * with stack, refresh or replace. The name is what cancel and dispel remove. */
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
/** Reject the effects with effect.immune while the condition holds. */
export const immuneWhen = (condition: Condition, ...effects: Part<Effect>[]) =>
  sequence(ensure(not(condition), 'effect.immune'), parallel(...effects))
/** Remove the layers of a named effect that this entity applied. Layers from other sources
 * remain. */
export const cancel = (slot: string | Location, id: string): Effect => ({
  kind: 'cancel',
  target: target(slot),
  id,
})
/** Remove every layer of a named effect, whoever applied it. */
export const dispel = (slot: string | Location, id: string): Effect => ({
  kind: 'dispel',
  target: target(slot),
  id,
})
/** Output to the host, never fed back into the event queue implicitly. */
export const emit = (name: string, value: Expression = 1): Effect => ({ kind: 'emit', name, value })

/** Limits for a component. Writes and displayed values are clamped to the range. */
export const bounds = (min: number, max: number): Bounds => ({ min, max })
/** A named state value of an entity. A number is a numeric column with optional bounds. A type
 * schema declares structured or non-numeric data. */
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
/** Set the initial data of a component declared by a type or a template. */
export const values = (component: Component | string, value: Values['value']): Values => ({
  kind: 'values',
  component: typeof component === 'string' ? component : component.id,
  value,
})
/** A read-only value computed from other components. It is updated whenever an input changes. */
export const derive = (id: string, value: Expression): Component => ({ kind: 'derive', id, value })
/** Replace a part that has the same id. Without it a duplicate id is an error, and so is
 * overriding a missing one. */
export const override = <T extends { id: string } | Partial<NumericType> | Values>(item: T) => ({
  kind: 'override' as const,
  item,
})
/** Give a rule a name. A stable name lets a variant replace a rule without reordering effects or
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

/** A game object made of components, relations and rules. Pass another entity as a part to
 * inherit from it. */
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
/** The components an entity needs to be selected by a system. */
export const matching = (...components: string[]) => components
/** Apply rules to every entity that has all the queried components. */
export const system = (id: string, query: string[], ...rules: Part<Rule>[]): System => ({
  kind: 'system',
  id,
  query,
  rules: rules.flat(),
})

/** A named selection of entities by required components, with optional conditions and ordering. */
export const query = (
  id: string,
  requires: string[],
  options: Omit<Query, 'kind' | 'id' | 'requires'> = {},
): Query => ({ kind: 'query', id, requires, ...options })
/** Narrow an existing query under a new id. Required components and conditions are combined. */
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
/** Assemble entities, systems, queries and other games into one declaration. Pass it to
 * compileGame to run it. */
export function game(...parts: Part<GamePart>[]): Game {
  return assembleGame(parts.flat())
}
/** Like entity, but accepts Result parts and returns errors as data. */
export const entityResult = (id: string, ...parts: ResultPart<EntityPart>[]) =>
  withParts(parts, (items) => entitySchema.parse(entity(id, items)))
/** Like system, but accepts Result parts and returns errors as data. */
export const systemResult = (id: string, query: string[], ...parts: ResultPart<Rule>[]) =>
  withParts(parts, (items) => {
    checkTree(query)
    return gameSchema.shape.systems.element.parse(system(id, query, items))
  })
/** Like game, but accepts Result parts and returns errors as data. */
export const gameResult = (...parts: ResultPart<GamePart>[]) => withParts(parts, assembleGame, 'game')
