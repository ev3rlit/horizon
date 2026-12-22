import { z } from 'zod'
import {
  openContextTools,
  contextDocumentSchema,
  contextReportSchema,
  translationSheetSchema,
  toolRequestSchema,
  changesSchema,
  type ToolRequest,
} from './core-context.js'
import { readFile, passThrough } from './contracts.js'
import { preview } from './documents.js'
import { readSource, source, readOperand, type Source } from './input.js'
import { inputFile, text, type Environment } from './protocol.js'
import { operation, type IdentifierQuery, type Resource } from './registry.js'

const scope = text.describe('Scope ID inside the supplied context document')
const base = z.int().positive().describe('Base revision of the detached context document')
const locale = text.describe('Canonical language tag')
const editable = z.union([contextReportSchema, contextDocumentSchema])

// One detached request per CLI invocation. Pass the projected document down
// a pipe to continue a preview. There is no port to write a file or session.
async function invoke(env: Environment, args: Source & { passThrough?: boolean }, request: ToolRequest) {
  const input = await readSource(env, args)
  const tools = input.interpret((value) =>
    openContextTools(value, { access: env.permissions.includes('edit') ? 'author' : 'preview' }),
  )
  try {
    const result = tools.run(request)
    if (!args.passThrough) return result
    return request.action === 'export' ? result.sheet : tools.document()
  } finally {
    tools.dispose()
  }
}
async function list({ file, env }: IdentifierQuery) {
  if (!file || file === '-') return
  const doc = (await readSource(env, { file })).interpret((value) => contextDocumentSchema.parse(value))
  return doc
}
export const scopeCommands: Partial<Resource> & Pick<Resource, 'operations'> = {
  identifiers: async (query) => {
    const doc = await list(query)
    return doc ? [...doc.program.inputs, ...doc.program.derived].map((entry) => entry.id) : []
  },
  suggestions: { scope: async (query) => (await list(query))?.scopes.map((scope) => scope.id) ?? [] },
  schemas: { 'context-document': contextDocumentSchema, 'context-request': toolRequestSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'list',
      summary: 'List scopes, local overrides and available keys',
      args: z.strictObject(source),
      result: contextReportSchema,
      run: ({ env }, args) => invoke(env, args, { action: 'list' }),
    }),
    ...(['inspect', 'trace'] as const).map((action) =>
      operation({
        ...readFile,
        verb: action,
        id: 'required',
        summary:
          action === 'trace'
            ? 'Trace active dependencies back to providers and source messages'
            : 'Inspect an effective value and its provider',
        args: z.strictObject({ ...source, scope }),
        result: contextReportSchema,
        run: ({ env, command }, args) =>
          invoke(env, args, { action, scope: args.scope, key: command.resource.id! }),
      }),
    ),
    operation({
      ...readFile,
      verb: 'preview',
      summary: 'Compare all declared presentation scopes without playing',
      args: z.strictObject(source),
      result: contextReportSchema,
      run: ({ env }, args) => invoke(env, args, { action: 'preview' }),
    }),
    operation({
      ...preview,
      verb: 'override',
      id: 'required',
      summary: 'Pin a typed JSON value in a detached preview',
      args: z.strictObject({
        ...source,
        scope,
        base,
        value: z.json().describe('JSON value, including quotes for strings'),
        passThrough,
      }),
      result: editable,
      run: ({ env, command }, args) =>
        invoke(env, args, {
          action: 'override',
          scope: args.scope,
          base: args.base,
          key: command.resource.id!,
          value: args.value,
        }),
    }),
    operation({
      ...preview,
      verb: 'inherit',
      id: 'required',
      summary: 'Remove a local override in a detached preview',
      args: z.strictObject({ ...source, scope, base, passThrough }),
      result: editable,
      run: ({ env, command }, args) =>
        invoke(env, args, {
          action: 'inherit',
          scope: args.scope,
          base: args.base,
          key: command.resource.id!,
        }),
    }),
    operation({
      ...preview,
      verb: 'apply',
      summary: 'Check and apply one atomic JSON change list to a detached preview',
      args: z.strictObject({ ...source, scope, base, changes: changesSchema, passThrough }),
      result: editable,
      run: ({ env }, args) =>
        invoke(env, args, {
          action: 'apply',
          scope: args.scope,
          base: args.base,
          changes: args.changes,
        }),
    }),
  ],
}

export const localization: Resource = {
  kind: 'localization',
  summary: 'Review translation sheets within a detached context document',
  schemas: { 'translation-sheet': translationSheetSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Validate revisions and report direct translation coverage',
      args: z.strictObject({ ...source, locale: locale.optional() }),
      result: contextReportSchema,
      run: ({ env }, args) =>
        invoke(env, args, { action: 'validate', ...(args.locale && { locale: args.locale }) }),
    }),
    operation({
      ...readFile,
      verb: 'export',
      summary: 'Export active messages and translation status for a locale',
      args: z.strictObject({ ...source, locale, passThrough }),
      result: z.union([contextReportSchema, translationSheetSchema]),
      run: ({ env }, args) => invoke(env, args, { action: 'export', locale: args.locale }),
    }),
    operation({
      ...preview,
      permissions: ['read', 'filesystem', 'preview', 'edit'],
      verb: 'import',
      summary: 'Relink a reviewed sheet in a copy and optionally emit the document',
      args: z.strictObject({
        ...source,
        base,
        sheet: inputFile('Translation sheet JSON or YAML (- for stdin)'),
        passThrough,
      }),
      result: editable,
      async run({ env }, args) {
        const sheet = await readOperand(env, args.sheet, 'sheet')
        return invoke(env, args, {
          action: 'import',
          base: args.base,
          sheet: sheet.interpret((data) => translationSheetSchema.parse(data)),
        })
      },
    }),
  ],
}
