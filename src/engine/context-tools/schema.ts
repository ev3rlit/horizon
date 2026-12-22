import { z } from 'zod'
import { contextKey, changesSchema, scopeSchema, contextSchema } from '../context/schema.js'
import { id } from '../identifier.js'
import { language } from '../localization/message.js'
import { catalogSchema, translationSheetSchema } from '../localization/catalog.js'

const revision = z.int().positive()
export const contextDocumentSchema = z.strictObject({
  version: z.literal(1),
  revision,
  program: contextSchema,
  scopes: z.array(scopeSchema),
  catalog: catalogSchema.optional(),
  fallback: z.record(language, z.array(language)).optional(),
  display: z.array(contextKey).optional(),
})
export type ContextDocument = z.output<typeof contextDocumentSchema>

const field = { scope: id, key: contextKey }
export const toolRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('inspect'), ...field }),
  z.strictObject({ action: z.literal('trace'), ...field }),
  z.strictObject({ action: z.literal('preview') }),
  z.strictObject({ action: z.literal('override'), ...field, base: revision, value: z.json() }),
  z.strictObject({ action: z.literal('inherit'), ...field, base: revision }),
  z.strictObject({ action: z.literal('apply'), scope: id, base: revision, changes: changesSchema }),
  z.strictObject({ action: z.literal('validate'), locale: language.optional() }),
  z.strictObject({ action: z.literal('export'), locale: language }),
  z.strictObject({ action: z.literal('import'), base: revision, sheet: translationSheetSchema }),
])
export type ToolRequest = z.infer<typeof toolRequestSchema>
const keys = z.array(contextKey)
const node = z.strictObject({
  scope: id,
  key: contextKey,
  type: z.enum(['string', 'number', 'boolean', 'json']),
  unit: z.string().optional(),
  value: z.json(),
  provider: id.nullable(),
  path: z.array(id),
  reads: keys,
  readers: keys,
  possible: keys,
  source: z.string().optional(),
  message: z
    .strictObject({
      id,
      object: id,
      field: id,
      sourceRevision: revision,
      file: z.string().optional(),
      path: z.array(z.union([z.string(), z.int()])),
      requested: language.optional(),
      locale: language.optional(),
      skipped: z
        .array(z.strictObject({ locale: language, reason: z.enum(['needsReview', 'missing']) }))
        .optional(),
    })
    .optional(),
})
export const contextReportSchema = z.strictObject({
  revision,
  action: z.enum([
    'list',
    'inspect',
    'trace',
    'preview',
    'override',
    'inherit',
    'apply',
    'validate',
    'export',
    'import',
  ]),
  scopes: z.array(scopeSchema).optional(),
  keys: keys.optional(),
  node: node.optional(),
  trace: z.array(node).optional(),
  affected: z.array(z.strictObject({ id, changed: keys, providers: keys, evaluated: keys })).optional(),
  views: z.array(z.strictObject({ id, kind: id, values: z.record(contextKey, z.json()) })).optional(),
  coverage: z
    .strictObject({ total: z.int(), approved: z.int(), missing: z.int(), needsReview: z.int() })
    .optional(),
  sheet: translationSheetSchema.optional(),
})
export type ContextReport = z.infer<typeof contextReportSchema>
