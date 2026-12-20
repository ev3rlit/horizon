import { z } from 'zod'
import { conditionSchema, valueTypeSchema, type SourcePath } from './core.js'
import { constraint, property, struct } from './core-properties.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { mapSources } from './locations.js'
import { orderedParts } from './ordered-parts.js'
import { entityId } from './program.js'
import { inputFile } from './protocol.js'
import { operation, type Resource } from './registry.js'

const field = z.strictObject({ kind: z.literal('property'), id: entityId, schema: valueTypeSchema })
const check = z.strictObject({ kind: z.literal('constraint'), condition: conditionSchema })
const shape = z.strictObject({
  type: z.literal('struct'),
  fields: z.record(entityId, valueTypeSchema),
  constraints: z.array(conditionSchema).optional(),
}) satisfies z.ZodType<ReturnType<typeof struct>>
const part = z.union([z.discriminatedUnion('kind', [field, check]), shape])
const members = orderedParts(part, z.array(part))
const conditions = orderedParts(conditionSchema)
const input = z.strictObject({ ...source, passThrough })
const fields = input.extend({
  condition: inputFile('Predicate or list of predicates to append (- for stdin)').optional(),
})

type Member = z.output<typeof field> | z.output<typeof check>
type Entry = { member: Member; doc: SourceDocument; path: SourcePath; expanded?: boolean }

// A complete type is itself a fragment. Record the source of each flattened
// member while letting struct() order fields and retain constraint order.
function expand(doc: SourceDocument, items: z.output<typeof part>[]): Entry[] {
  return items.flatMap((item, i): Entry[] => {
    const path = Array.isArray(doc.value) ? [i] : []
    if ('kind' in item) return [{ member: item, doc, path }]
    return [
      ...Object.entries(item.fields).map(([name, type]) => ({
        member: property(name, type),
        doc,
        path: [...path, 'fields', name],
        expanded: true,
      })),
      ...(item.constraints ?? []).map((predicate, j) => ({
        member: constraint(predicate),
        doc,
        path: [...path, 'constraints', j],
        expanded: true,
      })),
    ]
  })
}
function assemble(doc: SourceDocument, entries: Entry[]) {
  const origin = mapSources(doc.diagnose, ([group, i, ...rest]) => {
    if (group !== 'parts' || typeof i !== 'number') return
    const entry = entries[i]
    if (!entry) return
    return { diagnose: entry.doc.diagnose, path: entry.expanded ? entry.path : [...entry.path, ...rest] }
  })
  return located(origin, () => struct(entries.map((e) => e.member)))
}

export const structResources: Resource[] = [
  {
    kind: 'property',
    aliases: ['properties'],
    summary: 'A named field of a structured component',
    schemas: { property: field },
    operations: [
      operation({
        ...readFile,
        verb: 'create',
        id: 'required',
        identifier: entityId,
        summary: 'Name one value type for use in a struct',
        args: input,
        result: field,
        async run({ env, command }, args) {
          const doc = await readSource(env, args)
          return property(command.resource.id!, doc.interpret(valueTypeSchema.parse))
        },
      }),
    ],
  },
  {
    kind: 'struct',
    aliases: ['structs'],
    summary: 'Structured value types with named fields and ordered constraints',
    schemas: { struct: shape, 'struct-part': members.schema, 'struct-condition': conditions.schema },
    operations: (['create', 'compose'] as const).map((verb) => {
      const creating = verb === 'create'
      return operation({
        ...readFile,
        verb,
        summary: creating
          ? 'Assemble properties, constraints and reusable structs'
          : 'Extend a struct with more fields or predicates',
        args: creating
          ? fields
          : fields.extend({ with: inputFile('Struct parts to append (- for stdin)').optional() }),
        conditions: creating ? undefined : [{ when: 'with', otherwise: { require: ['condition'] } }],
        result: shape,
        async run({ env }, args) {
          const files = comparisonInputs(env)
          const base = await readSource(files, args)
          const entries = expand(base, creating ? members.read(base) : [base.interpret(shape.parse)])
          if ('with' in args && typeof args.with === 'string') {
            const extra = await readOperand(files, args.with, 'with')
            entries.push(...expand(extra, members.read(extra)))
          }
          if (args.condition) {
            const extra = await readOperand(files, args.condition, 'condition')
            for (const [i, predicate] of conditions.read(extra).entries())
              entries.push({
                member: constraint(predicate),
                doc: extra,
                path: Array.isArray(extra.value) ? [i] : [],
                expanded: true,
              })
          }
          return assemble(base, entries)
        },
      })
    }),
  },
]
