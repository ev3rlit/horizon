import { z } from 'zod'
import { exactTicks } from '../../chrono/ticks.js'
import { timeUnit } from '../../composition/schema.js'
import { checkTree, freeze } from '../../declarations.js'
import { EngineFault, issue, schemaIssue, type SourcePath } from '../../result.js'
import { areaSchema } from '../abilities/area.js'
import type { AbilityState } from '../abilities/runtime.js'
import { conditionSchema } from '../abilities/suspension.js'
import { extensionId, tag } from '../abilities/tags.js'

// Match the deep runtime freeze, including nested wait conditions. Keep
// branded primitive units intact and leave the imported mutable schemas local.
export type Immutable<T> = T extends string | number | boolean | null | undefined
  ? T
  : T extends { kind: 'execute'; parameters: AbilityState }
    ? Readonly<T>
    : { readonly [K in keyof T]: Immutable<T[K]> }

/** Use the same identifier alphabet as the definition registry, including
 * its pinned Unicode version. Display names never serve as lookup keys. */
export const identifier = z.string().refine((value) => {
  try {
    tag(value)
    return true
  } catch {
    return false
  }
}, 'Invalid gameplay identifier')
const display = z.string().trim().min(1)
const interval = timeUnit.refine(
  (n) => n > 0 && exactTicks(n) !== undefined,
  'Expected a positive whole number of microseconds',
)
const count = z.int().min(1).max(512)
const receiver = z.enum(['owner', 'target'])
const area = areaSchema.extend({ kind: z.literal('area'), center: receiver })
const destination = z.union([receiver, z.literal('recipient'), area])
export type Destination = Readonly<z.infer<typeof destination>>
const damage = z.strictObject({ kind: z.literal('damage'), amount: z.number().positive() })
const change = z.strictObject({ kind: z.literal('change'), attribute: identifier, delta: z.number() })
const callerChange = z
  .strictObject({
    kind: z.literal('callerChange'),
    attribute: identifier,
    tag: identifier,
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    defaultValue: z.number().optional(),
  })
  .refine(
    ({ minimum, maximum }) => minimum === undefined || maximum === undefined || minimum <= maximum,
    {
      message: 'The caller range must be ordered',
      path: ['maximum'],
    },
  )
export const contribution = z.discriminatedUnion('kind', [damage, change, callerChange])
export type Impact = Readonly<z.infer<typeof damage | typeof change>>
export type Contribution = Readonly<z.infer<typeof contribution>>
export type EffectEdit = Contribution & { readonly to?: never }
const grant = z.strictObject({ kind: z.literal('grantTag'), tag: identifier })
const cue = z.strictObject({ kind: z.literal('cue'), tag: identifier })
const extension = z.string().refine((value) => {
  try {
    extensionId(value)
    return true
  } catch {
    return false
  }
}, 'Invalid gameplay extension identifier')
// The public state type is already deeply readonly, including recursive JSON.
const parameters: z.ZodType<AbilityState> = z.record(z.string(), z.json())
const effectPart = z.discriminatedUnion('kind', [
  grant,
  cue,
  ...contribution.options,
  z.strictObject({ kind: z.literal('assetTag'), tag: identifier }),
  z.strictObject({ kind: z.literal('unlessTargetHas'), tags: z.array(identifier).min(1) }),
  z.strictObject({
    kind: z.literal('execute'),
    id: extension,
    parameters,
  }),
  z.strictObject({ kind: z.literal('permanent') }),
  z.strictObject({ kind: z.literal('duration'), seconds: interval }),
  z.strictObject({ kind: z.literal('every'), seconds: interval, changes: z.array(contribution).min(1) }),
  z.strictObject({
    kind: z.literal('stack'),
    by: z.enum(['source', 'target']),
    maximum: z.int().positive(),
    overflow: z.enum(['Deny', 'Refresh']).optional(),
    periodReset: z.enum(['OnApplication', 'Never']).optional(),
  }),
])
export type EffectPart = Immutable<z.infer<typeof effectPart>> & { readonly to?: never }
const origin = z.strictObject({
  from: identifier,
  paths: z.array(z.array(z.union([z.string().min(1), z.int().nonnegative()])).min(1)).min(1),
})
type Origin = Immutable<z.infer<typeof origin>>
const header = { version: z.literal(1), id: identifier }
const effect = z.strictObject({
  ...header,
  kind: z.literal('effect'),
  parts: z.array(effectPart).min(1),
  origin: origin.optional(),
})
export type Effect = Readonly<
  Omit<z.infer<typeof effect>, 'parts' | 'origin'> & {
    parts: readonly EffectPart[]
    origin?: Origin
  }
>
const cost = z.strictObject({ attribute: identifier, amount: z.number().positive() })
const pay = z.strictObject({ kind: z.literal('pay'), costs: z.array(cost).min(1) })
const refund = z.strictObject({ kind: z.literal('refund'), payment: z.literal('current') })
export type Price = Readonly<z.infer<typeof cost>>
export type Payment = Readonly<{ kind: 'pay'; costs: readonly Price[] }>
export type Refund = Readonly<z.infer<typeof refund>>

const wait = z.strictObject({
  kind: z.literal('wait'),
  until: conditionSchema.superRefine((c, ctx) => {
    if (c.kind === 'delay' && !interval.safeParse(c.seconds).success)
      ctx.addIssue({ code: 'custom', path: ['seconds'], message: 'Invalid cast interval' })
    const key = 'tag' in c ? 'tag' : 'attribute' in c ? 'attribute' : undefined
    if (key && !identifier.safeParse(Reflect.get(c, key)).success)
      ctx.addIssue({ code: 'custom', path: [key], message: 'Invalid gameplay identifier' })
  }),
})
export type Signal = Immutable<z.infer<typeof wait>>
const direct = { to: destination, cue: identifier.optional() }
const apply = z.strictObject({
  kind: z.literal('apply'),
  to: destination,
  effect: z.union([identifier, effect]),
  stacks: count.optional(),
  onDenied: z.enum(['skip', 'stop']).optional(),
})
const commit = z.strictObject({
  kind: z.literal('commit'),
  key: identifier,
  payment: pay,
  cooldown: z.union([identifier, effect]).optional(),
})
const actions = [
  cue,
  wait,
  damage.extend(direct),
  change.extend(direct),
  z.strictObject({ kind: z.literal('interrupt'), signal: wait }),
  z.strictObject({ kind: z.literal('cooldown'), seconds: interval, tag: identifier.optional() }),
] as const
type Action =
  | Immutable<z.infer<(typeof actions)[number]>>
  | Immutable<Omit<z.infer<typeof apply>, 'effect'> & { effect: string | Effect }>
  | Readonly<{ kind: 'commit'; key: string; payment: Payment; cooldown?: string | Effect }>

export type Step =
  | Action
  | { readonly kind: 'sequence'; readonly steps: readonly Step[] }
  | { readonly kind: 'parallel'; readonly steps: readonly Step[] }
  | { readonly kind: 'race'; readonly steps: readonly Step[] }
  | { readonly kind: 'repeat'; readonly count: number; readonly steps: readonly Step[] }
  | {
      readonly kind: 'transaction'
      readonly payment: Payment
      readonly steps: readonly Step[]
      readonly onInterrupt?: Refund
    }
  | { readonly kind: 'named'; readonly label: string; readonly step: Step }

export const stepSchema: z.ZodType<Step> = z.lazy(() => stepUnion)
const stepUnion = z.discriminatedUnion('kind', [
  ...actions,
  apply,
  commit,
  z.strictObject({ kind: z.literal('sequence'), steps: z.array(stepSchema).min(1) }),
  z.strictObject({ kind: z.enum(['parallel', 'race']), steps: z.array(stepSchema).min(2).max(64) }),
  z.strictObject({ kind: z.literal('repeat'), count, steps: z.array(stepSchema).min(1) }),
  z.strictObject({
    kind: z.literal('transaction'),
    payment: pay,
    steps: z.array(stepSchema).min(1),
    onInterrupt: refund.optional(),
  }),
  z.strictObject({ kind: z.literal('named'), label: identifier, step: stepSchema }),
])
// Derive the selector vocabulary from the same discriminants as the
// authoring format. Editors can offer every supported step without a
// second, independently maintained list of strings.
export const stepKind = z.enum(
  stepUnion.options.flatMap<Step['kind']>(({ shape: { kind } }) =>
    'options' in kind ? kind.options : [kind.value],
  ),
)
export const abilitySchema = z.strictObject({
  ...header,
  kind: z.literal('ability'),
  name: display.optional(),
  assetTags: z.array(identifier).min(1).optional(),
  unlessTargetHas: z.array(identifier).min(1).optional(),
  whileCasting: z.array(identifier).min(1).optional(),
  steps: z.array(stepSchema).min(1),
  onComplete: z.array(stepSchema).min(1).optional(),
  origin: origin.optional(),
})
export type Ability = Readonly<{
  version: 1
  kind: 'ability'
  id: string
  name?: string
  assetTags?: readonly string[]
  unlessTargetHas?: readonly string[]
  whileCasting?: readonly string[]
  steps: readonly Step[]
  onComplete?: readonly Step[]
  origin?: Origin
}>
export type Recipe = Effect | Ability
export const schema: z.ZodType<Recipe> = z.discriminatedUnion('kind', [abilitySchema, effect])

export function checked<T>(schema: z.ZodType<T>, input: unknown, path: SourcePath = []): T {
  checkTree(input)
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, path))
  return freeze(parsed.data)
}
export const read = (input: unknown) => checked(schema, input)
export const readAbility = (input: unknown): Ability => checked(abilitySchema, input)
export const readEffect = (input: unknown): Effect => checked(effect, input)
export type Parts<T> = [id: string, first: T, ...rest: T[]] | [first: T, ...rest: T[]]

/** Local recipes can go straight into apply/compose without a global
 * counter. Hash the schema-normalized data in field order. A collision
 * cannot silently alias two different definitions: the library compares
 * the definitions themselves. Public, persistent content should name IDs. */
export function identify<T extends Recipe>(
  id: string | undefined,
  parse: (data: unknown) => T,
  data: object,
): T {
  const recipe = parse({ ...data, id: id ?? 'Local' })
  if (id !== undefined) return recipe
  const text = JSON.stringify(recipe)
  let key = 14695981039346656037n
  for (let i = 0; i < text.length; i++)
    key = BigInt.asUintN(64, (key ^ BigInt(text.charCodeAt(i))) * 1099511628211n)
  return parse({ ...recipe, id: 'Local.' + recipe.kind + '.' + key.toString(36) })
}
export function problem(code: string, path: SourcePath, message: string): never {
  throw new EngineFault(issue('spells.' + code, { phase: 'compile', path, message }))
}
