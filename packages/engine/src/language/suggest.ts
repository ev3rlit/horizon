import { member } from '../declarations.js'
import type { Cursor } from './cursor.js'

export type Suggestion = {
  label: string
  kind: 'property' | 'feature' | 'value'
  start: number
  end: number
  text: string
  required?: boolean
  detail?: string
  description?: string
}

// Only the JSON Schema subset emitted by the engine is needed here. Resolve
// local references on demand, one path segment at a time, including recursion.
type Schema = {
  type?: string
  'x-everlight-binds'?: string
  'x-everlight-requires'?: string
  $ref?: string
  $defs?: Record<string, Schema>
  items?: Schema
  properties?: Record<string, Schema>
  additionalProperties?: Schema | boolean
  oneOf?: Schema[]
  anyOf?: Schema[]
  required?: string[]
  enum?: unknown[]
  const?: unknown
  description?: string
  minimum?: number
  maximum?: number
}
function literals(rule?: Schema) {
  return rule?.enum ?? (rule && Object.hasOwn(rule, 'const') ? [rule.const] : [])
}
function accepts(rule: Schema, value: unknown, marker: string) {
  for (const label of ['kind', 'use']) {
    const tag = member(value, label)
    const allowed = literals(rule.properties?.[label])
    if (tag !== undefined && tag !== marker && allowed.length && !allowed.includes(tag)) return false
  }
  return true
}

function branches(root: Schema, rule: Schema, value: unknown, marker: string, depth = 0): Schema[] {
  if (depth > 16) return []
  if (rule.$ref === '#') return branches(root, root, value, marker, depth + 1)
  const name = rule.$ref?.match(/^#\/\$defs\/([^/]+)$/)?.[1]
  if (name && root.$defs && Object.hasOwn(root.$defs, name))
    return branches(root, root.$defs[name], value, marker, depth + 1)
  const choices = rule.oneOf ?? rule.anyOf
  if (choices) return choices.flatMap((choice) => branches(root, choice, value, marker, depth + 1))
  return accepts(rule, value, marker) ? [rule] : []
}
function describe(rule: Schema) {
  return [
    rule.type,
    rule.minimum !== undefined ? '≥ ' + rule.minimum : undefined,
    rule.maximum !== undefined ? '≤ ' + rule.maximum : undefined,
  ]
    .filter(Boolean)
    .join(' ')
}
function quote(text: string, json: boolean) {
  return !json && /^[A-Za-z_][\w.-]*$/.test(text) && !/^(true|false|null)$/i.test(text)
    ? text
    : JSON.stringify(text)
}
export function suggest(schema: Schema, focus: Cursor, json: boolean) {
  const { marker, key, start, end, colon, prefix } = focus
  const choices = new Map<string, Suggestion>()
  const bindings = new Set<string>()
  let layer = [schema],
    value = focus.root
  const path = key ? focus.path : focus.path.slice(0, -1)
  for (const part of path) {
    const linked = new Set<Schema>()
    for (const item of layer) {
      for (const rule of branches(schema, item, value, marker)) {
        const binding = rule['x-everlight-binds']
        if (typeof binding === 'string') bindings.add(binding)
        const child =
          typeof part === 'number'
            ? rule.items
            : ((member(rule.properties, part) as Schema | undefined) ?? rule.additionalProperties)
        if (!child || child === true) continue
        linked.add(child)
        // A union has no fields of its own, so its branches lose this mark.
        const inside = child['x-everlight-binds']
        if (typeof inside === 'string') bindings.add(inside)
      }
    }
    layer = [...linked]
    value = member(value, part)
  }
  for (const item of layer) {
    for (const rule of branches(schema, item, value, marker)) {
      if (key) {
        for (const [label, field] of Object.entries(rule.properties ?? {})) {
          if (member(value, label) !== undefined || !label.startsWith(prefix)) continue
          choices.set(label, {
            label,
            kind: 'property',
            start,
            end,
            text: quote(label, json) + (colon ? '' : ': '),
            required: rule.required?.includes(label) ?? false,
            ...(field.description && { description: field.description }),
            ...(field.type && { detail: describe(field) }),
          })
        }
        continue
      }
      const field = focus.path.at(-1)
      const selected =
        typeof field === 'number'
          ? rule.items
          : field
            ? (member(rule.properties, field) as Schema | undefined)
            : rule
      if (!selected) continue
      for (const target of branches(schema, selected, marker, marker)) {
        const required = target['x-everlight-requires']
        if (required && !bindings.has(required)) continue
        for (const literal of literals(target)) {
          const label = String(literal)
          if (!label.startsWith(prefix)) continue
          const feature = field === 'use'
          const description = feature ? rule.properties?.options?.description : target.description
          choices.set(label, {
            label,
            kind: feature ? 'feature' : 'value',
            start,
            end,
            text: typeof literal === 'string' ? quote(literal, json) : JSON.stringify(literal),
            ...(description && { description }),
          })
        }
      }
    }
  }
  return [...choices.values()]
}
