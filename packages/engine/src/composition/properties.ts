import { checkTree } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import type { Part } from './dsl.js'
import { checkNumberType } from './model.js'
import { valueTypeSchema, type Condition, type NumericType, type ValueType } from './schema.js'

type Attribute = Partial<NumericType>
type AttributePart = Attribute | { kind: 'override'; item: Attribute }
function conflict(path: SourcePath, previous?: SourcePath): never {
  throw new EngineFault(
    issue(previous ? 'field.duplicate' : 'field.missing', {
      phase: 'validation',
      path,
      context: previous ? { previous } : {},
    }),
  )
}

/** Build a numeric field type from attributes such as unit, minimum and default. Collect
 * independent attributes before resolving explicit replacements. No reordering of compose(),
 * arrays, conditions or effects. */
export function numeric(...parts: Part<AttributePart>[]): NumericType {
  checkTree(parts)
  const entries = parts.flat()
  type Entry = { name: string; value: unknown; path: SourcePath }
  const attributes = new Map<string, Entry>()
  const edits = new Map<string, Entry>()
  for (const [i, part] of entries.entries()) {
    const edit = 'kind' in part && part.kind === 'override'
    const target = edit ? edits : attributes
    for (const [name, value] of Object.entries(edit ? part.item : part)) {
      const path = edit ? ['parts', i, 'item', name] : ['parts', i, name]
      const key = name === 'initialize' || name === 'computed' ? 'default' : name
      const earlier = target.get(key)
      if (earlier) conflict(path, earlier.path)
      target.set(key, { name, value, path })
    }
  }
  for (const [key, edit] of edits) {
    if (!attributes.has(key)) conflict(edit.path)
    attributes.set(key, edit)
  }
  const schema = valueTypeSchema.parse(
    Object.fromEntries([...attributes.values()].map(({ name, value }) => [name, value])),
  )
  if (schema.type !== 'number' && schema.type !== 'integer')
    throw new TypeError('숫자 타입이 필요합니다.')
  checkNumberType(schema, [])
  return schema
}

/** A named field of a struct. */
export const property = (id: string, schema: ValueType) => ({ kind: 'property' as const, id, schema })
/** A condition that every value of the struct must satisfy. */
export const constraint = (condition: Condition) => ({ kind: 'constraint' as const, condition })
type Member = ReturnType<typeof property> | ReturnType<typeof constraint>
/** A data type with named fields and constraints. Use it as the schema of a component. */
export function struct(...parts: Part<Member>[]): Extract<ValueType, { type: 'struct' }> {
  const fields = new Map<string, ValueType>()
  const definitions = new Map<string, SourcePath>()
  const constraints: Condition[] = []
  for (const [i, part] of parts.flat().entries()) {
    if (part.kind === 'constraint') constraints.push(part.condition)
    else {
      if (fields.has(part.id)) conflict(['parts', i, 'id'], definitions.get(part.id))
      definitions.set(part.id, ['parts', i, 'id'])
      fields.set(part.id, part.schema)
    }
  }
  return {
    type: 'struct',
    fields: Object.fromEntries([...fields].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    ...(constraints.length && { constraints }),
  }
}
