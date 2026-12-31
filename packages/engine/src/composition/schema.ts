import { bundleSchema } from '../game-data/schema.js'
import * as z from 'zod'
import { maxDurationSeconds } from '../chrono/ticks.js'
import { commandInputSchema } from './argument.js'
import { errorCode, errorKind, errorDetailLimit, type ErrorSelector } from '../result.js'
import { unitSchema } from '../units/catalog.js'
import { rangeSchema } from '../units/range.js'
import { id, qualifiedId } from '../identifier.js'
import { canonical } from '../interval.js'

export { id }
// Ordinary JSON transport and numeric comparison identify both zeros.
// Apply that rule only to game numbers, preserving generic source documents.
export const scalar = z.number().overwrite(canonical)
export type DataValue = z.infer<ReturnType<typeof z.json>>
function normalizeOptions(value: DataValue): DataValue {
  // z.json has detached these containers from the author's input.
  if (typeof value === 'number') return canonical(value)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = normalizeOptions(value[i])
  } else if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) value[key] = normalizeOptions(value[key])
  }
  return value
}
export const operationOptions = z.json().overwrite(normalizeOptions)
export const timeUnit = scalar.min(0).max(maxDurationSeconds).brand<'Seconds'>()
export const probability = scalar.min(0).max(1).brand<'Probability'>()
const interval = scalar.min(0.001).max(maxDurationSeconds).brand<'Seconds'>()
export type Seconds = z.infer<typeof timeUnit>
export type Probability = z.infer<typeof probability>
export const fieldSchema = z.strictObject({ kind: z.literal('field'), id, input: commandInputSchema })
export type EventField = z.infer<typeof fieldSchema>
export const eventValueSchema = z.union([scalar, z.record(id, scalar)])
export type EventValue = z.infer<typeof eventValueSchema>

const fieldPath = z.array(id).min(1).max(32).optional()
export const signalKeySchema = qualifiedId(1)
export const referenceSchema = z.strictObject({
  kind: z.literal('ref'),
  entity: id.optional(),
  component: id,
  path: fieldPath,
})
export type Ref = z.infer<typeof referenceSchema>
export const storedChangeSchema = z.strictObject({
  target: referenceSchema.required({ entity: true }),
  value: operationOptions,
})
export type StoredChange = z.infer<typeof storedChangeSchema>
export const initialChangeSchema = storedChangeSchema.extend({ template: id.optional() })
export type InitialChange = z.infer<typeof initialChangeSchema>
export const relationship = z.strictObject({
  kind: z.literal('relation'),
  id,
  to: id,
  fields: z.record(id, operationOptions).optional(),
})
const relative = z.strictObject({
  kind: z.literal('related'),
  relation: id,
  component: id,
  path: fieldPath,
})
const location = z.discriminatedUnion('kind', [referenceSchema, relative])
export type Relation = z.infer<typeof relationship>
export type Location = z.infer<typeof location>
const localValue = z.strictObject({
  kind: z.literal('local').meta({ 'x-everlight-requires': 'local' }),
  id,
})
export type Local = z.infer<typeof localValue>
/** Use a function declared in the same game. It stands for one expression,
 * condition or effect, whichever the body of that function produces. */
export type Invoke = { kind: 'invoke'; function: string; args: Expression[] }
const invocation = z.strictObject({
  kind: z.literal('invoke'),
  function: id,
  args: z.lazy(() => z.array(expression).max(32)),
})
export type Call = {
  kind: 'call'
  id: string
  version: number
  options: DataValue
  args: Expression[]
}
const countSchema = z.strictObject({
  kind: z.literal('count'),
  relation: id,
  entity: id.optional(),
  where: z.record(id, operationOptions).optional(),
})
export type Count = z.infer<typeof countSchema>
export type Expression =
  | number
  | Call
  | Invoke
  | Count
  | Location
  | Local
  | { kind: 'gameTime' }
  | { kind: 'gameTick' }
  | { kind: 'payload'; field?: string }
  | { kind: 'reported'; id: string; fallback?: Expression }
  | { kind: 'sine'; period: Seconds; phase: number }
  | { kind: 'add' | 'multiply' | 'divide' | 'min' | 'max'; left: Expression; right: Expression }
  | { kind: 'choose'; condition: Condition; value: Expression; otherwise: Expression }
/** One draw from the rule's own stream. Only withValue accepts it, so a draw
 * has a name, happens once and is never repeated by reading the value. */
export type Random = { kind: 'random'; min: Expression; max: Expression; integer?: true }
const terms = () =>
  [
    referenceSchema,
    relative,
    countSchema,
    localValue,
    invocation,
    z.strictObject({ kind: z.literal('gameTime') }),
    z.strictObject({ kind: z.literal('gameTick') }),
    z.strictObject({
      kind: z.literal('call'),
      id: errorCode,
      version: z.int().positive(),
      options: operationOptions,
      args: z.array(expression).max(32),
    }),
    z.strictObject({ kind: z.literal('payload'), field: id.optional() }),
    z.strictObject({
      kind: z.literal('reported').meta({ 'x-everlight-requires': 'error' }),
      id,
      fallback: expression.optional(),
    }),
    z.strictObject({ kind: z.literal('sine'), period: interval, phase: scalar }),
    z.strictObject({
      kind: z.enum(['add', 'multiply', 'divide', 'min', 'max']),
      left: expression,
      right: expression,
    }),
    z.strictObject({
      kind: z.literal('choose'),
      condition: z.lazy(() => conditions),
      value: expression,
      otherwise: expression,
    }),
  ] as const
const expression: z.ZodType<Expression> = z.lazy(() =>
  z.union([scalar, z.discriminatedUnion('kind', terms())]),
)
const bindable: z.ZodType<Expression | Random> = z.lazy(() =>
  z.union([
    scalar,
    z.discriminatedUnion('kind', [
      ...terms(),
      z.strictObject({
        kind: z.literal('random'),
        min: expression,
        max: expression,
        integer: z.literal(true).optional(),
      }),
    ]),
  ]),
)
const comparison = z.strictObject({
  kind: z.enum(['above', 'below', 'equals']),
  left: expression,
  right: expression,
})
export type Condition =
  | z.infer<typeof comparison>
  | Invoke
  | { kind: 'and' | 'or'; conditions: Condition[] }
  | { kind: 'not'; condition: Condition }
const condition: z.ZodType<Condition> = z.lazy(() => conditions)
const conditions = z.discriminatedUnion('kind', [
  comparison,
  invocation,
  z.strictObject({ kind: z.enum(['and', 'or']), conditions: z.array(condition).min(1).max(64) }),
  z.strictObject({ kind: z.literal('not'), condition }),
])
export type Handler = ErrorSelector & { effects: Effect[] }
export const policySchema = z.strictObject({
  id,
  owner: z.enum(['source', 'target']),
  mode: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('stack'), limit: z.int().min(1).max(16384) }),
    z.strictObject({ kind: z.enum(['replace', 'refresh']) }),
  ]),
})
export type EffectPolicy = z.infer<typeof policySchema>
export type Boost = {
  kind: 'boost'
  target: Location
  value: Expression
  duration: Seconds
  curve: 'hold' | 'pulse'
  policy?: EffectPolicy
}
export const errorDetailSchema = z.strictObject({ id, value: expression })
export type ErrorDetail = z.infer<typeof errorDetailSchema>
const explanation = {
  code: errorCode,
  details: z.array(errorDetailSchema).min(1).max(errorDetailLimit).optional(),
}
export const reasonSchema = z.strictObject(explanation)
export type Reason = z.infer<typeof reasonSchema>
export type Effect =
  | ({ kind: 'ensure'; condition: Condition } & Reason)
  | ({ kind: 'reject' | 'fail' } & Reason)
  | Invoke
  | { kind: 'atomic'; effects: Effect[] }
  | { kind: 'withValue'; id: string; value: Expression | Random; effects: Effect[] }
  | { kind: 'recover'; effects: Effect[]; handlers: Handler[] }
  | { kind: 'set' | 'increment'; target: Location; value: Expression }
  | Boost
  | { kind: 'dispel' | 'cancel'; target: Location; id: string }
  | { kind: 'emit'; name: string; value: Expression }
  | { kind: 'wait'; duration: Seconds }
  | { kind: 'sequence'; effects: Effect[] }
  | { kind: 'parallel'; effects: Effect[] }
  | { kind: 'chance'; probability: Probability; effects: Effect[] }
  | { kind: 'guard'; condition: Condition; effects: Effect[] }
const effect: z.ZodType<Effect> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('ensure'), condition, ...explanation }),
    z.strictObject({ kind: z.enum(['reject', 'fail']), ...explanation }),
    invocation,
    z.strictObject({ kind: z.literal('atomic'), effects: effects() }),
    z.strictObject({
      kind: z.literal('withValue'),
      id,
      value: bindable,
      effects: effects().meta({ 'x-everlight-binds': 'local' }),
    }),
    z.strictObject({
      kind: z.literal('recover'),
      effects: effects(),
      handlers: z
        .array(
          z.strictObject({
            code: errorCode,
            kind: errorKind.optional(),
            effects: effects().meta({ 'x-everlight-binds': 'error' }),
          }),
        )
        .min(1)
        .max(64),
    }),
    z.strictObject({ kind: z.enum(['set', 'increment']), target: location, value: expression }),
    z.strictObject({ kind: z.enum(['dispel', 'cancel']), target: location, id }),
    z.strictObject({
      kind: z.literal('boost'),
      target: location,
      value: expression,
      duration: interval,
      curve: z.enum(['hold', 'pulse']),
      policy: policySchema.optional(),
    }),
    z.strictObject({ kind: z.literal('emit'), name: id, value: expression }),
    z.strictObject({ kind: z.literal('wait'), duration: interval }),
    z.strictObject({ kind: z.literal('sequence'), effects: effects() }),
    z.strictObject({ kind: z.literal('parallel'), effects: effects() }),
    z.strictObject({ kind: z.literal('chance'), probability, effects: effects() }),
    z.strictObject({ kind: z.literal('guard'), condition, effects: effects() }),
  ]),
)
function effects() {
  return z.array(effect).min(1).max(64)
}
/** A closed function over expressions. Supplied arguments stay in bound. */
export const functionSchema = z.strictObject({
  kind: z.literal('function'),
  parameters: z.array(id).max(32),
  bound: z.record(id, expression).optional(),
  body: z.union([expression, condition, effect, effects()]).meta({ 'x-everlight-binds': 'local' }),
})
export type FunctionDefinition = z.infer<typeof functionSchema>
export const frequencySchema = z.strictObject({
  kind: z.literal('frequency'),
  count: z.int().min(1).max(86400000),
  window: interval,
})
export type FrequencyTrigger = z.infer<typeof frequencySchema>
const changeTrigger = z.strictObject({
  kind: z.literal('changed'),
  source: location,
  direction: z.enum(['any', 'increase', 'decrease']),
})
export type ChangeTrigger = z.infer<typeof changeTrigger>
export const cadenceSchema = z.strictObject({ kind: z.literal('cadence'), id, trigger: frequencySchema })
export const portSchema = z.strictObject({
  direction: z.enum(['input', 'output', 'both']),
  range: rangeSchema,
  space: id,
  clock: z.union([id, cadenceSchema]),
})
export type PortContract = z.infer<typeof portSchema>
export const portUseSchema = portSchema.extend({
  ref: referenceSchema.required({ entity: true }),
  direction: z.enum(['input', 'output']),
})
export type PortUse = z.infer<typeof portUseSchema>
const trigger = z.discriminatedUnion('kind', [
  z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('event'),
      name: id,
      label: z.string().trim().min(1).max(48).optional(),
      target: z.literal('required').optional(),
      fields: z.array(fieldSchema).min(1).max(32).optional(),
    }),
    z.strictObject({ kind: z.literal('at'), time: timeUnit }),
    z.strictObject({ kind: z.literal('every'), period: interval }),
    z.strictObject({ kind: z.literal('deadline'), tick: location }),
    changeTrigger,
    frequencySchema,
  ]),
  conditions,
])
export const ruleSchema = z.strictObject({
  kind: z.literal('when'),
  id: id.optional(),
  trigger,
  access: z
    .strictObject({
      reads: z.array(location),
      writes: z.array(location),
      emits: z.array(id),
      relations: z.array(id).optional(),
    })
    .optional(),
  effects: effects(),
  ports: z.array(portUseSchema).min(1).max(64).optional(),
})
const boundsSchema = z.strictObject({ min: scalar, max: scalar })
export type Bounds = z.infer<typeof boundsSchema>
const port = portSchema.optional()
const numberType = z.strictObject({
  type: z.enum(['number', 'integer']),
  unit: unitSchema.optional(),
  space: id.optional(),
  min: scalar.optional(),
  max: scalar.optional(),
  exclusiveMin: scalar.optional(),
  default: scalar.optional(),
  initialize: expression.optional(),
  computed: expression.optional(),
  immutable: z.boolean().optional(),
})
export type NumericType = z.infer<typeof numberType>
const flags = {
  immutable: z.boolean().optional(),
  optional: z.boolean().optional(),
  nullable: z.boolean().optional(),
}
const primitiveType = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('boolean'), default: z.boolean().optional(), ...flags }),
  z.strictObject({
    type: z.literal('string'),
    default: z.string().optional(),
    minLength: z.int().nonnegative().optional(),
    ...flags,
  }),
  z.strictObject({
    type: z.literal('enum'),
    choices: z.array(id).min(1),
    default: id.optional(),
    ...flags,
  }),
  z.strictObject({ type: z.literal('entity'), requires: z.array(id), ...flags }),
  z.strictObject({ type: z.literal('asset'), collection: id, version: z.int().positive(), ...flags }),
])
export type KeyType = { type: 'string' } | { type: 'integer' } | { type: 'enum'; choices: string[] }
const keyType: z.ZodType<KeyType> = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('string') }),
  z.strictObject({ type: z.literal('integer') }),
  z.strictObject({ type: z.literal('enum'), choices: z.array(id).min(1) }),
])
type CollectionOptions = {
  default?: DataValue[]
  maxLength?: number
  immutable?: boolean
  optional?: boolean
  nullable?: boolean
}
export type StoredType =
  | z.infer<typeof primitiveType>
  | (CollectionOptions & { type: 'array'; element: ValueType; uniqueBy?: string })
  | (CollectionOptions & { type: 'map'; key: KeyType; value: ValueType; uniqueValues?: boolean })
export type ValueType =
  | NumericType
  | StoredType
  | {
      type: 'struct'
      fields: Record<string, ValueType>
      constraints?: Condition[]
    }
  | { type: 'tag' }
export const valueTypeSchema: z.ZodType<ValueType> = z.lazy(() =>
  z.discriminatedUnion('type', [
    numberType,
    primitiveType,
    z.strictObject({
      type: z.literal('array'),
      element: valueTypeSchema,
      uniqueBy: id.optional(),
      ...flags,
      default: z.array(operationOptions).optional(),
      maxLength: z.int().nonnegative().optional(),
    }),
    z.strictObject({
      type: z.literal('map'),
      key: keyType,
      value: valueTypeSchema,
      uniqueValues: z.boolean().optional(),
      ...flags,
      default: z.array(operationOptions).optional(),
      maxLength: z.int().nonnegative().optional(),
    }),
    z.strictObject({ type: z.literal('tag') }),
    z.strictObject({
      type: z.literal('struct'),
      fields: z.record(id, valueTypeSchema),
      constraints: z.array(condition).optional(),
    }),
  ]),
)
const inputs = z.record(id, operationOptions)
export const valuesSchema = z.strictObject({
  kind: z.literal('values'),
  component: id,
  value: operationOptions,
})
export type Values = z.infer<typeof valuesSchema>
const layer = z.strictObject({
  bases: z.array(id).optional(),
  values: inputs.optional(),
  components: z.array(id),
})
export type Layer = z.infer<typeof layer>
const templates = z.record(id, layer)
export const component = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('component'),
    id,
    initial: scalar,
    bounds: boundsSchema.optional(),
    port,
  }),
  z.strictObject({ kind: z.literal('derive'), id, value: expression, port }),
  z.strictObject({ kind: z.literal('data'), id, schema: valueTypeSchema.optional(), port }),
])
export const maxEntityComponents = 128
export const maxEntityRules = 128
export const entitySchema = z.strictObject({
  kind: z.literal('entity'),
  id,
  components: z.array(component).max(maxEntityComponents),
  bases: z.array(id).optional(),
  templates: templates.optional(),
  omit: z.array(id).optional(),
  values: inputs.optional(),
  relations: z.array(relationship).max(128).optional(),
  rules: z.array(ruleSchema).max(maxEntityRules),
})
const system = z.strictObject({
  kind: z.literal('system'),
  id,
  allowEmpty: z.boolean().optional(),
  query: z.array(id).min(1).max(128),
  rules: z.array(ruleSchema).min(1).max(128),
})
const deletion = z.enum(['detach', 'restrict', 'cascade'])
const multiplicity = z.strictObject({
  min: z.int().nonnegative().optional(),
  max: z.int().nonnegative().optional(),
})
const linkRule = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('requires'), relation: id }),
  z.strictObject({ kind: z.literal('allows'), key: id, asset: referenceSchema, property: id }),
  z.strictObject({
    kind: z.literal('excludes'),
    asset: referenceSchema,
    property: id,
    equals: operationOptions,
    where: inputs,
  }),
])
export const relationTypeSchema = z.strictObject({
  kind: z.literal('relationType'),
  id,
  from: z.array(id),
  to: z.array(id),
  inverse: id.optional(),
  outgoing: multiplicity.optional(),
  incoming: multiplicity.optional(),
  owned: z.boolean().optional(),
  fields: z.record(id, valueTypeSchema).optional(),
  unique: z.array(z.array(id).min(1)).optional(),
  onSourceDelete: deletion.optional(),
  onTargetDelete: deletion.optional(),
  constraints: z.array(linkRule).optional(),
})
export type RelationType = z.infer<typeof relationTypeSchema>
export const querySchema = z.strictObject({
  kind: z.literal('query'),
  id,
  requires: z.array(id).min(1).max(128),
  where: condition.optional(),
  include: z.array(id).optional(),
  traverse: z.strictObject({ start: id, relation: id }).optional(),
  within: z
    .strictObject({
      coordinates: z.array(referenceSchema).min(1).max(16),
      center: z.array(scalar).min(1).max(16),
      radius: scalar.nonnegative(),
      unit: unitSchema,
      space: id,
    })
    .optional(),
  orderBy: z.array(z.strictObject({ value: expression, direction: z.enum(['asc', 'desc']) })).optional(),
  limit: z.int().nonnegative().optional(),
})
export type Query = z.infer<typeof querySchema>
export const gameSchema = z.strictObject({
  version: z.literal(1),
  types: z.record(id, valueTypeSchema).optional(),
  functions: z.record(id, functionSchema).optional(),
  templates: templates.optional(),
  entities: z.array(entitySchema),
  systems: z.array(system).max(256),
  queries: z.array(querySchema).max(256).optional(),
  relationTypes: z.array(relationTypeSchema).max(256).optional(),
  catalog: bundleSchema.optional(),
  processors: z
    .array(
      z.strictObject({
        id,
        version: z.uint32().positive(),
        parameters: operationOptions,
      }),
    )
    .min(1)
    .max(64)
    .optional(),
})
export type Trigger = z.infer<typeof trigger>
export type Rule = z.infer<typeof ruleSchema>
export type Component = z.infer<typeof component>
export type Entity = z.infer<typeof entitySchema>
export type System = z.infer<typeof system>
export type Game = z.infer<typeof gameSchema>

export const inputSchema = z.strictObject({
  at: scalar.min(0).max(86400),
  event: id,
  entity: id.optional(),
  value: eventValueSchema.optional(),
})
export const replaySchema = z
  .array(inputSchema)
  .max(4096)
  .superRefine((inputs, ctx) => {
    for (let i = 1; i < inputs.length; i++)
      if (inputs[i].at < inputs[i - 1].at)
        ctx.addIssue({ code: 'custom', path: [i, 'at'], message: '입력을 시간 순서로 정렬하세요.' })
  })
export type GameInput = z.infer<typeof replaySchema>[number]

export { expression as expressionSchema, condition as conditionSchema }
