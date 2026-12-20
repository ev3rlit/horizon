import { z } from 'zod'
import { flagName } from './options.js'
import { parse, reject } from './protocol.js'

const keys = z.array(z.string()).min(1).readonly().optional()
const terms = z
  .strictObject({
    require: keys,
    exclude: keys,
    oneOf: z.array(z.string()).min(2).readonly().optional(),
    choices: z.record(z.string(), z.array(z.string()).min(1).readonly()).readonly().optional(),
  })
  .readonly()
const condition = z
  .strictObject({
    when: z.string(),
    is: z.union([z.string(), z.boolean()]).optional(),
    then: terms.optional(),
    otherwise: terms.optional(),
  })
  .readonly()
export type ArgumentCondition = z.output<typeof condition>
type Terms = z.output<typeof terms>

// Expand only the alternatives of a single branch, never the product of
// independent conditions. Share these terms with schema and shell projection.
function branches(terms?: Terms): (Terms | undefined)[] {
  const alternatives = terms?.oneOf
  if (!alternatives) return [terms]
  return alternatives.map((key, index) => ({
    require: [...(terms.require ?? []), key],
    exclude: [...(terms.exclude ?? []), ...alternatives.filter((_, i) => i !== index)],
    choices: terms.choices,
  }))
}

function alternatives(args: z.ZodObject, { when, is, then, otherwise }: ArgumentCondition) {
  function field(key: string) {
    if (!Object.hasOwn(args.shape, key)) throw Error('Unknown condition argument ' + key)
    const shape: z.ZodType = args.shape[key]
    const absent = shape.safeParse(undefined)
    if (absent.success && absent.data !== undefined)
      throw Error('Conditions use explicitly provided arguments only: ' + key)
    return shape
  }
  const input = field(when)
  if (!then && !otherwise) throw Error('Empty condition for ' + when)
  // Missing values take the alternative branch. For a value comparison,
  // enumerate the other choices so JSON Schema readers need no custom keywords.
  let other: false | { enum: (string | boolean)[] } = false
  if (is !== undefined) {
    const schema = z.toJSONSchema(input, { io: 'input' })
    const choices = schema.type === 'boolean' ? [true, false] : schema.enum
    if (!choices?.includes(is)) throw Error('Expected an enum or boolean choice for ' + when)
    const remaining = choices.filter(
      (value): value is string | boolean =>
        value !== is && (typeof value === 'string' || typeof value === 'boolean'),
    )
    if (remaining.length) other = { enum: remaining }
  }
  // Some readers merge the accepted keys of intersected objects. Mirror
  // a closed base's key set in every branch, leaving field types on the
  // base. Open extension objects must continue accepting their own keys.
  const closed = args.def.catchall instanceof z.ZodNever
  const allowed = closed ? Object.keys(args.shape) : undefined
  function branch(active: boolean, terms?: Terms) {
    const required = [...(terms?.require ?? [])]
    const excluded = terms?.exclude ?? []
    const names = [...required, ...excluded]
    const limited = Object.entries(terms?.choices ?? {})
    if (
      terms &&
      ((!names.length && !limited.length) ||
        names.includes(when) ||
        new Set(names).size !== names.length)
    )
      throw Error('Invalid condition targets for ' + when)
    for (const key of names) field(key)
    const properties: Record<string, unknown> = Object.fromEntries(
      (allowed ?? required).map((key) => [key, {}]),
    )
    for (const [key, values] of limited) {
      const schema = z.toJSONSchema(field(key), { io: 'input' })
      if (
        key === when ||
        !schema.enum ||
        new Set(values).size !== values.length ||
        values.some((value) => !schema.enum?.includes(value))
      )
        throw Error('Invalid condition choices for ' + key)
      properties[key] = { enum: values }
    }
    for (const key of excluded) properties[key] = false
    properties[when] = active ? (is === undefined ? {} : { const: is }) : other
    if (active) required.push(when)
    return { type: 'object', properties, required, additionalProperties: !closed }
  }
  for (const terms of [then, otherwise]) {
    if (!terms?.choices) continue
    const keys = Object.keys(terms.choices)
    if (!keys.length || keys.some((key) => terms.exclude?.includes(key)))
      throw Error('Invalid condition choices for ' + when)
  }
  return {
    anyOf: [
      ...branches(then).map((terms) => branch(true, terms)),
      ...branches(otherwise).map((terms) => branch(false, terms)),
    ],
  }
}

/** Project each argument onto the values still possible on an unfinished
 * CLI line. Propagate implications in both directions, e.g. --window needs
 * --frequency which excludes --step. No enumeration of whole commands. */
export function completionChoices(
  args: z.ZodObject,
  rules: readonly ArgumentCondition[] | undefined,
  supplied: ReadonlyMap<string, string>,
) {
  type Value = string | undefined
  const domains = new Map<string, Set<Value>>()
  function domain(key: string) {
    let options = domains.get(key)
    if (options) return options
    const field: z.ZodType = args.shape[key]
    const schema = z.toJSONSchema(field, { io: 'input' })
    // Presence is sufficient for open-ended values. CLI boolean flags
    // can only be set to true, even when the SDK accepts explicit false.
    options = new Set<Value>(
      supplied.has(key)
        ? [supplied.get(key)]
        : schema.type === 'boolean'
          ? ['true']
          : (schema.enum?.map(String) ?? ['']),
    )
    if (!supplied.has(key) && field.safeParse(undefined).success) options.add(undefined)
    domains.set(key, options)
    return options
  }
  const present = (set: Set<Value>) => set.size > Number(set.has(undefined))
  const fits = (terms?: Terms) =>
    !terms?.require?.some((key) => !present(domain(key))) &&
    !terms?.exclude?.some((key) => !domain(key).has(undefined)) &&
    (!terms?.choices ||
      Object.entries(terms.choices).every(([key, choices]) => {
        const set = domain(key)
        return (
          (set.has(undefined) && !terms.require?.includes(key)) ||
          choices.some((value) => set.has(value))
        )
      }))
  const constraints = (rules ?? []).map((rule) => ({
    rule,
    yes: branches(rule.then),
    no: branches(rule.otherwise),
  }))
  let changed
  do {
    changed = false
    for (const { rule, yes, no } of constraints) {
      const choices = domain(rule.when)
      const possible = new Set<Terms | undefined>()
      const matched = yes.filter(fits),
        unmatched = no.filter(fits)
      for (const value of choices) {
        const active = rule.is === undefined ? value !== undefined : value === String(rule.is)
        const paths = active ? matched : unmatched
        if (paths.length) for (const path of paths) possible.add(path)
        else {
          choices.delete(value)
          changed = true
        }
      }
      if (!possible.size) return () => false
      // Retain a value (including omission) if any remaining branch
      // accepts it. A key unrestricted on the first path needs no pruning.
      const paths = [...possible]
      const first = paths[0]
      if (!first) continue
      const keys = new Set([
        ...(first.require ?? []),
        ...(first.exclude ?? []),
        ...Object.keys(first.choices ?? {}),
      ])
      for (const key of keys) {
        const set = domain(key)
        for (const value of set) {
          const allowed = paths.some((path) => {
            if (value === undefined) return !path?.require?.includes(key)
            if (path?.exclude?.includes(key)) return false
            const choices =
              path?.choices && Object.hasOwn(path.choices, key) ? path.choices[key] : undefined
            return !choices || choices.includes(value)
          })
          if (!allowed) {
            set.delete(value)
            changed = true
          }
        }
      }
    }
  } while (changed)
  return (key: string, value?: string) => {
    const choices = domains.get(key)
    return !choices || (value === undefined ? present(choices) : choices.has(value))
  }
}

function label(rule: ArgumentCondition) {
  return flagName(rule.when) + (rule.is === undefined ? '' : ' ' + String(rule.is))
}

export function describeCondition(rule: ArgumentCondition) {
  function words(terms: Terms) {
    return [
      ...(terms.require ? ['requires ' + terms.require.map(flagName).join(', ')] : []),
      ...(terms.oneOf ? ['requires exactly one of ' + terms.oneOf.map(flagName).join(', ')] : []),
      ...(terms.exclude ? ['excludes ' + terms.exclude.map(flagName).join(', ')] : []),
      ...Object.entries(terms.choices ?? {}).map(
        ([key, values]) => 'limits ' + flagName(key) + ' to ' + values.join(', '),
      ),
    ].join(' and ')
  }
  const yes = rule.then ? label(rule) + ' ' + words(rule.then) : ''
  const no = rule.otherwise ? 'Without ' + label(rule) + ' the command ' + words(rule.otherwise) : ''
  return [yes, no].filter(Boolean).join('. ')
}

/** Project the same registration into the public JSON Schema and the
 * executable Zod parser. Rules never open documents or call the handler. */
export function withConditions<A extends z.ZodObject>(
  args: A,
  definitions?: readonly ArgumentCondition[],
) {
  if (!definitions) return { args }
  const conditions = z.array(condition).min(1).readonly().parse(definitions)
  const clauses = conditions.map((rule) => alternatives(args, rule))
  const checked = args.superRefine((values, ctx) => {
    for (const rule of conditions) {
      const active =
        rule.is === undefined ? Object.hasOwn(values, rule.when) : values[rule.when] === rule.is
      const branch = active ? rule.then : rule.otherwise
      if (!branch) continue
      const chosen = branch.oneOf?.filter((key) => Object.hasOwn(values, key))
      const conflict =
        branch.exclude?.find((key) => Object.hasOwn(values, key)) ??
        chosen?.[1] ??
        Object.entries(branch.choices ?? {}).find(
          ([key, list]) => Object.hasOwn(values, key) && !list.some((choice) => choice === values[key]),
        )?.[0]
      const key =
        conflict ??
        branch.require?.find((key) => !Object.hasOwn(values, key)) ??
        (chosen?.length === 0 ? branch.oneOf?.[0] : undefined)
      if (!key) continue
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message: describeCondition(rule),
        params: { optionCode: conflict ? 'input.conflict' : 'input.required' },
      })
    }
  })
  const meta = args.meta()
  const allOf = [...(Array.isArray(meta?.allOf) ? meta.allOf : []), ...clauses]
  return { args: checked.meta({ ...meta, allOf }), conditions }
}

export function parseArguments<A extends z.ZodObject>(args: A, raw: unknown) {
  try {
    return parse(args, raw, ['arguments'])
  } catch (error) {
    if (error instanceof z.ZodError) {
      const first = error.issues[0]
      const code = first.code === 'custom' && first.params?.optionCode
      if (code === 'input.conflict' || code === 'input.required')
        reject(code, ['arguments', String(first.path[1])], first.message)
    }
    throw error
  }
}
