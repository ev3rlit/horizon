import { z } from 'zod'
import { expressionSchema, override, unitSchema, type SourcePath } from './core.js'
import { numeric } from './core-properties.js'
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

// The engine exports the complete recursive type. The command also needs
// partial attributes before a type or a supplier has been chosen.
const numberType = z.strictObject({
  type: z.enum(['number', 'integer']),
  unit: unitSchema.optional(),
  space: entityId.optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  exclusiveMin: z.number().optional(),
  default: z.number().optional(),
  initialize: expressionSchema.optional(),
  computed: expressionSchema.optional(),
  immutable: z.boolean().optional(),
}) satisfies z.ZodType<ReturnType<typeof numeric>>
const attrs = numberType.partial()
const edited = z.strictObject({ kind: z.literal('override'), item: attrs })
const attribute = z.union([attrs, edited])
const attributes = orderedParts(attribute, z.array(attribute))
const changes = orderedParts(attrs, z.array(attrs))
const input = z.strictObject({ ...source, passThrough })

type Piece = {
  value: z.output<typeof attribute>
  doc: SourceDocument
  path: SourcePath
  wrapped: boolean
}
function pieces(doc: SourceDocument, wrap = false): Piece[] {
  const values = wrap ? changes.read(doc).map(override) : attributes.read(doc)
  return values.map((value, i) => ({
    value,
    doc,
    path: Array.isArray(doc.value) ? [i] : [],
    wrapped: wrap,
  }))
}

function resolveNumeric(base: SourceDocument, parts: Piece[]) {
  const origins = mapSources(base.diagnose, (path) => {
    const [key, index, ...rest] = path
    if (key === 'parts' && typeof index === 'number') {
      const part = parts[index]
      if (!part) return
      const field = part.wrapped && rest[0] === 'item' ? rest.slice(1) : rest
      return { diagnose: part.doc.diagnose, path: [...part.path, ...field] }
    }
    // After collection the engine reports invalid defaults on the final
    // type. An explicit replacement can precede the replaced attribute.
    if (typeof key !== 'string') return
    const part =
      parts.find((p) => 'kind' in p.value && Object.hasOwn(p.value.item, key)) ??
      parts.find((p) => Object.hasOwn(p.value, key))
    if (!part) return
    const prefix = 'kind' in part.value && !part.wrapped ? ['item'] : []
    return {
      diagnose: part.doc.diagnose,
      path: [...part.path, ...prefix, ...path],
    }
  })
  return located(origins, () => numeric(parts.map((p) => p.value)))
}

export const numericResource: Resource = {
  kind: 'numeric',
  summary: 'Numeric field attributes, explicit replacements and range checks',
  schemas: {
    numeric: numberType,
    'numeric-part': attributes.schema,
    'numeric-replacement': changes.schema,
  },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      summary: 'Combine numeric attributes into one number or integer type',
      args: input,
      result: numberType,
      async run({ env }, args) {
        const main = await readSource(env, args)
        return resolveNumeric(main, pieces(main))
      },
    }),
    ...(['compose', 'override'] as const).map((verb) =>
      operation({
        ...readFile,
        verb,
        summary:
          verb === 'compose'
            ? 'Supply additional numeric attributes'
            : 'Replace existing numeric attributes explicitly',
        args: input.extend({ with: inputFile('Numeric attributes or list (- for stdin)') }),
        result: numberType,
        async run({ env }, args) {
          const files = comparisonInputs(env)
          const base = await readSource(files, args)
          const original = pieces(base)
          const extra = await readOperand(files, args.with, 'with')
          return resolveNumeric(base, [...original, ...pieces(extra, verb === 'override')])
        },
      }),
    ),
  ],
}
