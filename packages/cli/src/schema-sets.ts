import { z } from 'zod'
import {
  compileSchemasResult,
  inspectSchemas,
  schemaSetSchema,
  schemaRef,
  standardSchemas,
} from './core-schemas.js'
import { passThrough, readFile } from './contracts.js'
import { editSchemas, locateEdits } from './declaration-edits.js'
import { comparisonInputs, readSource, source, type Source, type SourceDocument } from './input.js'
import { evaluatedInspection, inspectorInput, inspectSummary } from './inspection.js'
import { locationSchema } from './locations.js'
import { reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const id = schemaSetSchema.shape.id
const entry = schemaRef.omit({ kind: true }).extend({ source: locationSchema.shape.source })
const entries = z.array(entry)
const { steps, locatedSteps } = editSchemas(id)
const subject = z.strictObject({ ...source, passThrough })
const report = z.strictObject({ id, entries, steps })
const readCatalog = {
  effect: 'read',
  permissions: ['read'],
  argumentPermissions: { file: ['filesystem'] },
} as const

export function linkSchemas(doc: SourceDocument) {
  return doc.interpret((raw) => unwrap(compileSchemasResult(raw)))
}
async function select(env: Environment, args: Source) {
  return args.file || args.stdin || args.inputFormat
    ? linkSchemas(await readSource(env, args))
    : standardSchemas
}

const sets: Resource = {
  kind: 'schema-set',
  aliases: ['schema-sets'],
  summary: 'Document types, filename suffixes and tags bound to installed engine validators',
  schemas: { 'schema-set': schemaSetSchema },
  identifier: id,
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check bindings, tags and ordered edits in a schema set',
      args: subject,
      result: z.union([
        schemaSetSchema,
        z.strictObject({
          valid: z.literal(true),
          id,
          entries: z.int().nonnegative(),
          steps: z.int().nonnegative(),
        }),
      ]),
      async run({ env }, args) {
        const plan = linkSchemas(await readSource(env, args))
        return args.passThrough
          ? plan.ir
          : { valid: true, id: plan.ir.id, entries: plan.entries.length, steps: plan.steps.length }
      },
    }),
    operation({
      ...readCatalog,
      verb: 'compile',
      summary: 'Return a reusable schema set, using the standard catalog when no source is supplied',
      args: subject,
      result: schemaSetSchema,
      run: async ({ env }, args) => (await select(env, args)).ir,
    }),
    operation({
      ...readCatalog,
      argumentPermissions: { ...readCatalog.argumentPermissions, inspector: ['filesystem'] },
      verb: 'inspect',
      summary: 'List active types and ordered edits in a custom or standard catalog',
      args: subject.extend({ inspector: inspectorInput }),
      result: z.strictObject({
        kind: schemaSetSchema.shape.kind,
        schemas: report,
        inspection: evaluatedInspection.optional(),
      }),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const plan = await select(files, args)
        const schemas = inspectSchemas(plan)
        return {
          kind: plan.ir.kind,
          schemas,
          ...(args.inspector && { inspection: await inspectSummary(files, args.inspector, schemas) }),
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Locate added, replaced and removed types in the original schema set',
      args: subject,
      result: z.strictObject({ id, steps: locatedSteps }),
      async run({ env }, args) {
        const doc = await readSource(env, args)
        const plan = linkSchemas(doc)
        return { id: plan.ir.id, steps: locateEdits(doc, plan.steps) }
      },
    }),
  ],
}

const types: Resource = {
  kind: 'document-type',
  aliases: ['document-types'],
  identifier: id,
  async identifiers({ env, file }) {
    return (await select(env, { file })).entries.map((v) => v.id)
  },
  summary: 'One active schema binding in a project or in the standard catalog',
  operations: [
    operation({
      ...readCatalog,
      verb: 'get',
      id: 'optional',
      summary: 'Read available document types and the origin of each active validator',
      args: subject,
      result: z.union([entries, entry]),
      async run({ env, command }, args) {
        const plan = await select(env, args)
        const name = command.resource.id
        if (!name) return plan.entries
        return (
          plan.entries.find((e) => e.id === name) ??
          reject('schemas.unknown', ['resource', 'id'], '선택한 모음에 없는 문서 형식입니다.', {
            id: name,
          })
        )
      },
    }),
    operation({
      ...readCatalog,
      verb: 'query',
      summary: 'Resolve a document kind or filename without opening that document, or return null',
      args: subject.extend({
        tag: text.describe('Value of the kind field').optional(),
        filename: text.describe('Filename hint used if kind is not registered').optional(),
      }),
      conditions: [{ when: 'tag', otherwise: { require: ['filename'] } }],
      result: entry.nullable(),
      async run({ env }, args) {
        return (await select(env, args)).match(args.tag, args.filename) ?? null
      },
    }),
    operation({
      ...readCatalog,
      verb: 'export',
      id: 'required',
      summary: 'Export the input JSON Schema for an active document type or alias',
      args: subject,
      result: z.record(z.string(), z.json()),
      async run({ env, command }, args) {
        return unwrap((await select(env, args)).json(command.resource.id!))
      },
    }),
  ],
}
export const schemaResources = [sets, types]
