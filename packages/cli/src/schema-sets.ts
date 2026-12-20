import { z } from 'zod'
import {
  compileSchemasResult,
  inspectSchemas,
  schemaSetSchema,
  schemaRef,
  standardSchemas,
  standardBindings,
  type SchemaPlan,
} from './core-schemas.js'
import { passThrough, readFile } from './contracts.js'
import { createType, schemaEdits, schemaRecipes } from './schema-authoring.js'
import { activeMember, editSchemas, locateEdits, sourceSpan } from './declaration-edits.js'
import {
  comparisonInputs,
  readOperand,
  readSource,
  source,
  type Source,
  type SourceDocument,
} from './input.js'
import { evaluatedInspection, inspectorInput, inspectSummary } from './inspection.js'
import { locationSchema } from './locations.js'
import { inputFile, reject, text, unwrap, type Environment } from './protocol.js'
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
function documentType(plan: SchemaPlan, name: string) {
  return (
    plan.entries.find((e) => e.id === name) ??
    reject('schemas.unknown', ['resource', 'id'], '선택한 모음에 없는 문서 형식입니다.', { id: name })
  )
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
  schemas: {
    'schema-set': schemaSetSchema,
    'schema-part': schemaEdits.schema,
    'schema-reference': schemaRef,
  },
  suggestions: {
    remove: async ({ env, file }) =>
      file ? (await select(env, { file })).entries.map((e) => e.id) : [],
  },
  identifier: id,
  operations: [
    ...schemaRecipes,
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
  suggestions: { key: async () => Object.keys(standardBindings) },
  operations: [
    createType,
    operation({
      ...readFile,
      verb: 'resolve',
      id: 'required',
      summary: 'Locate the final active binding in the original catalog text',
      args: subject,
      result: entry.extend({ source: sourceSpan }),
      async run({ env, command }, args) {
        const doc = await readSource(env, args)
        const entry = documentType(linkSchemas(doc), command.resource.id!)
        return { ...entry, source: unwrap(doc.span(entry.source)) }
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      id: 'optional',
      summary:
        'Check a document against an explicit or inferred input schema without linking or executing it',
      args: subject.extend({
        input: inputFile('Document to check (- for stdin). The optional --file selects the catalog'),
      }),
      result: z.union([
        z.strictObject({ valid: z.literal(true), id, key: id }),
        z.record(z.string(), z.json()),
        z.array(z.json()),
      ]),
      async run({ env, command }, args) {
        const files = comparisonInputs(env)
        const plan = await select(files, args)
        const id = command.resource.id
        const explicit = id ? documentType(plan, id) : undefined
        const doc = await readOperand(files, args.input, 'input')
        const raw = doc.value
        const tag = raw && typeof raw === 'object' && 'kind' in raw ? raw.kind : undefined
        const selected = explicit ?? plan.match(tag, args.input)
        if (!selected)
          reject(
            'document-type.unmatched',
            ['arguments', 'input'],
            '문서 종류나 파일명에 맞는 형식이 없습니다. 문서 형식 ID를 지정하세요.',
            { file: args.input },
          )
        // The validator may fill defaults. Forward the declaration as supplied.
        doc.interpret((value) => plan.validator(selected.id)!.parse(value))
        return args.passThrough ? raw : { valid: true, id: selected.id, key: selected.key }
      },
    }),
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
        return name ? documentType(plan, name) : plan.entries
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
      summary: 'Export the input JSON Schema or the binding declaration for an active type',
      args: subject.extend({ emit: z.enum(['schema', 'reference']).optional() }),
      result: z.union([schemaRef, z.object({ $schema: text }).catchall(z.json())]),
      async run({ env, command }, args) {
        const plan = await select(env, args)
        const name = command.resource.id!
        if (args.emit === 'reference')
          return activeMember(schemaRef, plan.ir, documentType(plan, name).source)
        return unwrap(plan.json(name))
      },
    }),
  ],
}
export const schemaResources = [sets, types]
