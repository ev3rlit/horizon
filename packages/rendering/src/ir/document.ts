import { z } from 'zod'
import { attempt, type Result } from '../engine'
import { hashText } from '../shader/hash'
import { canonical, freeze } from './data'
import { fail } from './fault'
import { documentSchema, featureSchema, materialSchema } from './schema'
import type { Document, Feature, Material } from './types'

// A union reports the failure of every member. The member that got furthest into the data is
// the one the author meant.
function deepest(issue: z.core.$ZodIssue): { path: PropertyKey[]; message: string } {
  if (issue.code !== 'invalid_union') return { path: issue.path, message: issue.message }
  const inner = issue.errors.flat().map(deepest)
  inner.sort((a, b) => b.path.length - a.path.length)
  const best = inner[0]
  if (!best?.path.length) return { path: issue.path, message: best?.message ?? issue.message }
  return { path: [...issue.path, ...best.path], message: best.message }
}

const checks = new WeakMap<z.ZodType, WeakSet<object>>()
function check<T extends object>(input: unknown, schema: z.ZodType<T>, what: string): T {
  const checked = checks.get(schema) ?? new WeakSet<object>()
  if (typeof input === 'object' && input !== null && checked.has(input)) return input as T
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const issues = parsed.error.issues.map(deepest).map(({ path, message }) => ({
      path: path.map((key) => (typeof key === 'number' ? key : String(key))),
      message,
    }))
    fail(
      'schema',
      issues[0].path,
      `Not a valid ${what}: ${issues[0].message}`,
      { issues: issues.slice(0, 32), total: issues.length },
      'validation',
    )
  }
  const data = freeze(parsed.data)
  checked.add(data)
  checks.set(schema, checked)
  return data
}

/** Checks unknown data and returns it as a frozen rendering document. Throws with the path. */
export const parseDocument = (input: unknown): Document =>
  check(typeof input === 'string' ? json(input) : input, documentSchema, 'rendering document')
/** Checks unknown data like `parseDocument` and returns a Result. */
export const parseDocumentResult = (input: unknown): Result<Document> =>
  attempt(() => parseDocument(input), 'validation', 'render.schema')

/** Checks one feature, for tools that exchange features without a document. */
export const parseFeature = (input: unknown): Feature =>
  check(typeof input === 'string' ? json(input) : input, featureSchema, 'rendering feature')
/** Checks one feature like `parseFeature` and returns a Result. */
export const parseFeatureResult = (input: unknown): Result<Feature> =>
  attempt(() => parseFeature(input), 'validation', 'render.schema')

/** Checks one material, for tools that exchange materials without a document. */
export const parseMaterial = (input: unknown): Material =>
  check(typeof input === 'string' ? json(input) : input, materialSchema, 'rendering material')

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (error) {
    fail('json', [], `The text is not JSON: ${(error as Error).message}`, {}, 'validation')
  }
}

/** Writes a document as JSON with sorted keys, so that equal documents give equal text. */
export const serializeDocument = (document: Document): string => canonical(document)

// Provenance does not change what is drawn, and must not miss the plan cache. Descriptions stay
// in, because a plan carries them to reports.
const semantics = (document: Document): Document => ({
  kind: document.kind,
  version: document.version,
  id: document.id,
  features: document.features.map((feature) => ({ ...feature, edits: undefined })),
  materials: document.materials,
  ...(document.orders?.length && { orders: document.orders }),
})
const texts = new WeakMap<Document, string>()
/** The canonical text that decides whether two documents mean the same. */
export function documentKey(document: Document): string {
  const known = texts.get(document)
  if (known !== undefined) return known
  const text = canonical(semantics(document))
  if (Object.isFrozen(document)) texts.set(document, text)
  return text
}
/** Identifies the meaning of a document. Where its parts came from does not count. */
export const hashDocument = (document: Document): string => hashText(documentKey(document))

/** Returns the JSON Schema of a document, a feature or a material for editors and AI tools. */
export function renderingJsonSchema(of: 'document' | 'feature' | 'material' = 'document'): object {
  const schemas = { document: documentSchema, feature: featureSchema, material: materialSchema }
  return z.toJSONSchema(schemas[of], { io: 'input', reused: 'ref' })
}
