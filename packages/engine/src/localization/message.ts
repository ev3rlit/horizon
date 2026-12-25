import { z } from 'zod'
import { checkTree } from '../declarations.js'
import { id } from '../identifier.js'
import { EngineFault, issue, type SourcePath, type ErrorContext } from '../result.js'
import type { ContextValue, ValueType } from '../context/schema.js'

export const language = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => {
    try {
      return Intl.getCanonicalLocales(value)[0] === value
    } catch {
      return false
    }
  }, 'Expected a canonical locale tag')
const argument = z.union([
  z.enum(['text', 'number', 'count', 'list']),
  z.strictObject({
    kind: z.literal('date'),
    timeZone: z.string().min(1),
    calendar: z.string().min(1).optional(),
  }),
  z.strictObject({ kind: z.literal('currency'), currency: z.string().regex(/^[A-Z]{3}$/) }),
  z.strictObject({ kind: z.literal('unit'), unit: z.string().min(1) }),
])
export const parameters = z.record(id, argument)
export type Parameters = z.infer<typeof parameters>
const sentence = z.string().min(1).max(16384)
export const pattern = z.union([
  sentence,
  z.strictObject({
    plural: id,
    forms: z.record(z.string().regex(/^(zero|one|two|few|many|other)$/), sentence),
  }),
])
export type Pattern = z.infer<typeof pattern>
export const messageSchema = z.strictObject({
  kind: z.literal('message'),
  text: pattern,
  args: parameters,
})
export const messageRefSchema = z.strictObject({ kind: z.literal('messageRef'), object: id, field: id })
export const message = (text: Pattern, args: Parameters = {}) => ({
  kind: 'message' as const,
  text,
  args,
})
export const messageRef = (object: string, field: string) => ({
  kind: 'messageRef' as const,
  object,
  field,
})
export function problem(code: string, path: SourcePath, context: ErrorContext = {}): never {
  throw new EngineFault(
    issue('localization.' + code, { phase: 'validation', kind: 'rejection', path, context }),
  )
}
export function argumentType(arg: Parameters[string]): ValueType {
  return { type: arg === 'text' ? 'string' : arg === 'list' ? 'json' : 'number' }
}

// Only named placeholders and escaped braces are recognized. In particular,
// interpolation cannot execute markup, property lookups or expressions.
const tokens = /\{\{|\}\}|\{([A-Za-z][A-Za-z0-9_-]{0,63})\}|[{}]/g
export function validatePattern(text: Pattern, args: Parameters, path: SourcePath) {
  if (typeof text !== 'string' && (args[text.plural] !== 'count' || !Object.hasOwn(text.forms, 'other')))
    problem('plural', path)
  const forms = typeof text === 'string' ? [text] : Object.values(text.forms)
  for (const form of forms) {
    const used = new Set<string>()
    for (const [token, name] of form.matchAll(tokens)) {
      if (token.length === 1) problem('brace', path)
      if (name) {
        if (!Object.hasOwn(args, name)) problem('placeholder', path, { name })
        used.add(name)
      }
    }
    for (const name of Object.keys(args)) if (!used.has(name)) problem('placeholder', path, { name })
  }
}
type Formatter = (value: ContextValue) => string
function formatter(locale: string, arg: Parameters[string], path: SourcePath): Formatter {
  function fail(): never {
    return problem('argument', path)
  }
  if (arg === 'text') return (v) => (typeof v === 'string' ? v : fail())
  if (arg === 'list') {
    const list = new Intl.ListFormat(locale)
    return (v) =>
      Array.isArray(v) && v.every((item) => typeof item === 'string')
        ? list.format(v as string[])
        : fail()
  }
  try {
    const policy = typeof arg === 'object' ? arg : undefined
    if (policy?.kind === 'date') {
      const format = new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: policy.timeZone,
        calendar: policy.calendar,
      })
      if (policy.calendar && format.resolvedOptions().calendar !== policy.calendar)
        problem('format', path)
      return (v) =>
        typeof v === 'number' && Number.isSafeInteger(v) && Math.abs(v) <= 8.64e15
          ? format.format(v)
          : fail()
    }
    const options: Intl.NumberFormatOptions =
      policy?.kind === 'currency'
        ? { style: 'currency', currency: policy.currency }
        : policy?.kind === 'unit'
          ? { style: 'unit', unit: policy.unit }
          : {}
    const format = new Intl.NumberFormat(locale, options)
    return (v) =>
      typeof v === 'number' &&
      Number.isFinite(v) &&
      (arg !== 'count' || (Number.isSafeInteger(v) && v >= 0))
        ? format.format(v)
        : fail()
  } catch {
    problem('format', path)
  }
}
export function compilePattern(locale: string, text: Pattern, args: Parameters, path: SourcePath) {
  validatePattern(text, args, path)
  const formats = Object.entries(args).map(
    ([name, arg]) => [name, formatter(locale, arg, [...path, name])] as const,
  )
  const plural = typeof text === 'string' ? null : new Intl.PluralRules(locale)
  return (values: Record<string, ContextValue>) => {
    checkTree(values)
    if (
      !values ||
      Array.isArray(values) ||
      typeof values !== 'object' ||
      Object.keys(values).length !== formats.length
    )
      problem('argument', path)
    const fields = new Map(
      formats.map(([key, format]) => {
        if (!Object.hasOwn(values, key)) problem('argument', [...path, key])
        return [key, format(values[key])]
      }),
    )
    const form =
      typeof text === 'string'
        ? text
        : (text.forms[plural!.select(values[text.plural] as number)] ?? text.forms.other)
    return form.replace(tokens, (token: string, key?: string) => (key ? fields.get(key)! : token[0]))
  }
}
