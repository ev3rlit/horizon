import { z } from 'zod'
import {
  removeSchema,
  replaceSchema,
  schemaAlias,
  schemaParts,
  schemaRef,
  schemaSetResult,
  schemaSetSchema,
  standardSchemas,
  useSchema,
  type SchemaPart,
} from './core-schemas.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { overlaidSource } from './locations.js'
import { editChoice, orderedOrigins, orderedParts } from './ordered-parts.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

const id = schemaSetSchema.shape.id
export const schemaEdits = orderedParts(schemaParts.element, schemaParts)
const operand = inputFile('A binding, edit, nested schema set or ordered list (- for stdin)').optional()
function compile(name: string, prefix: SchemaPart[], additions: SchemaPart[]) {
  const declaration = unwrap(schemaSetResult(name, prefix, additions))
  return unwrap(standardSchemas.link(declaration)).ir
}

export const createType = operation({
  verb: 'create',
  id: 'required',
  effect: 'read',
  permissions: ['read'],
  summary: 'Bind a file suffix and optional kind tags to one installed validator',
  args: z.strictObject({
    key: id.describe('Validator to use, defaulting to the new ID').optional(),
    tags: schemaRef.shape.tags.describe('Document kind strings that select the validator').optional(),
    passThrough,
  }),
  result: schemaRef,
  run({ command }, args) {
    const name = command.resource.id!
    const entry = schemaAlias(name, useSchema(args.key ?? name, ...(args.tags ?? [])))
    compile('Binding', [], [entry])
    return entry
  },
})

export const schemaRecipes = [
  operation({
    verb: 'create',
    id: 'required',
    effect: 'read',
    permissions: ['read'],
    argumentPermissions: { with: ['filesystem'] },
    summary: 'Create a catalog, optionally nesting the standard set before applying ordered edits',
    args: z.strictObject({ base: z.literal('standard').optional(), with: operand, passThrough }),
    result: schemaSetSchema,
    async run({ env, command }, args) {
      const prefix = args.base ? [standardSchemas.ir] : []
      const name = command.resource.id!
      if (!args.with) return compile(name, prefix, [])
      const extra = await readOperand(env, args.with, 'with')
      const additions = schemaEdits.read(extra)
      return located(orderedOrigins('parts', extra, prefix.length, false, extra), () =>
        compile(name, prefix, additions),
      )
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append edits, replace a binding or remove an active document type',
    args: z.strictObject({
      ...source,
      passThrough,
      with: operand,
      replace: inputFile('Replacement binding (- for stdin)').optional(),
      remove: id.optional(),
    }),
    conditions: editChoice,
    result: schemaSetSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const doc = await readSource(files, args)
      // A later removal or replacement can repair an unresolved binding.
      // Resolve keys and tags only after all the edits have been assembled.
      const { id, parts } = doc.interpret(schemaSetSchema.parse)
      const count = parts.length
      if (args.remove) {
        const edit = removeSchema(args.remove)
        return located(
          (error) => (error.path[0] === 'parts' && error.path[1] === count ? [] : doc.diagnose(error)),
          () => compile(id, parts, [edit]),
        )
      }
      if (args.replace) {
        const extra = await readOperand(files, args.replace, 'replace')
        const edit = replaceSchema(extra.interpret(schemaRef.parse))
        const diagnose = overlaidSource(doc.diagnose, ['parts', count, 'entry'], extra.diagnose)
        return located(diagnose, () => compile(id, parts, [edit]))
      }
      const extra = await readOperand(files, args.with!, 'with')
      const additions = schemaEdits.read(extra)
      return located(orderedOrigins('parts', doc, count, false, extra), () =>
        compile(id, parts, additions),
      )
    },
  }),
]
