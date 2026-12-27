import { z } from 'zod'
import { checkSchema } from './check.js'
import { validateReferences } from './references.js'

/** The index is build output. Every field is read from the sources, so nothing
 * here may be written by hand. Fields that could not be read stay absent. */
export const SCHEMA_VERSION = 3

const text = z.string().min(1)
const place = z.strictObject({ file: text, line: z.int().positive() })
const parameter = z.strictObject({
  name: text,
  type: text,
  optional: z.literal(true).optional(),
  rest: z.literal(true).optional(),
  /** Source text of the default. It is never evaluated. */
  default: text.optional(),
  description: text.optional(),
})
const signature = z.strictObject({
  text,
  parameters: z.array(parameter),
  returns: text,
  /** The author wrote no return type, so this is the checker's own spelling. */
  inferred: z.literal(true).optional(),
})
const example = z.strictObject({ code: text, ...place.shape })
export const functionSchema = z.strictObject({
  /** `<import path>#<name>`. Every alias is accepted wherever an id is. */
  id: text,
  name: text,
  module: text,
  kind: z.enum(['function', 'class']),
  signatures: z.array(signature).min(1),
  summary: text.optional(),
  returns: text.optional(),
  deprecated: z.string().optional(),
  aliases: z.array(text),
  /** Keys into the type table, for the types its signatures mention. */
  types: z.array(text),
  examples: z.array(example),
  source: place,
})
/** One name reachable from a value of the owner's type. */
export const memberSchema = z.strictObject({
  name: text,
  /** Absent when it can be called. */
  type: text.optional(),
  signatures: z.array(signature).min(1).optional(),
  optional: z.literal(true).optional(),
  readonly: z.literal(true).optional(),
  summary: text.optional(),
  returns: text.optional(),
  deprecated: z.string().optional(),
  types: z.array(text),
  examples: z.array(example),
  source: place,
})
export const typeSchema = z.strictObject({
  /** `<file>#<name>`, the key other entries refer to. `name()` is the unnamed
   * object that the function or method `name` returns. */
  id: text,
  name: text,
  kind: z.enum(['class', 'interface', 'type', 'enum', 'object']),
  /** Import paths, best first. Empty when it is reachable but not exported. */
  paths: z.array(text),
  /** Some path exports the class itself, not only its type. */
  value: z.literal(true).optional(),
  text,
  /** The declaration is longer than the index keeps. Read the source. */
  truncated: z.literal(true).optional(),
  summary: text.optional(),
  deprecated: z.string().optional(),
  members: z.array(memberSchema),
  types: z.array(text),
  source: place,
})
/** An exported value that cannot be called. */
export const constantSchema = z.strictObject({
  id: text,
  name: text,
  module: text,
  type: text,
  summary: text.optional(),
  deprecated: z.string().optional(),
  aliases: z.array(text),
  types: z.array(text),
  source: place,
})
const oldSection = z.strictObject({
  title: text,
  level: z.int().min(1).max(6),
  line: z.int().positive(),
  /** Markdown below the heading, up to the next one. */
  text: z.string(),
  /** Public paths whose names appear in this section's code. */
  uses: z.array(text),
})
const oldGuide = z.strictObject({
  /** Path below `docs/guides` without its extension. */
  id: text,
  topic: text,
  title: text,
  summary: text.optional(),
  file: text,
  sections: z.array(oldSection).min(1),
})
export const moduleSchema = z.strictObject({
  path: text,
  package: text,
  source: text,
  /** The comment tagged `@module` at the top of the entry file. */
  summary: text.optional(),
  values: z.array(text),
  types: z.array(text),
})
export const diagnosticSchema = z.strictObject({
  code: z.enum(['config', 'entry', 'symbol', 'duplicate', 'type']),
  severity: z.enum(['warning', 'error']),
  message: text,
  subject: text,
})
const legacy = z.strictObject({
  schemaVersion: z.literal(2),
  typescript: text,
  packages: z.array(z.strictObject({ name: text, version: text.optional() })),
  modules: z.array(moduleSchema),
  functions: z.array(functionSchema),
  types: z.array(typeSchema),
  constants: z.array(constantSchema),
  guides: z.array(oldGuide),
  diagnostics: z.array(diagnosticSchema),
  hash: text,
})
export const slug = text.regex(/^[a-z][a-z0-9-]*$/)
export const exampleId = text.regex(/^[a-z][a-z0-9-]*(\/[a-z][a-z0-9-]*)*$/)
export const relativePath = text.refine(
  (path) =>
    path === path.normalize('NFC') &&
    !/[\\:\0]/.test(path) &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
)
export const atSchema = z.strictObject({
  file: relativePath,
  line: z.int().positive(),
  column: z.int().positive(),
})
export const targetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('api'), id: text, via: text }),
  z.strictObject({ kind: z.literal('local'), id: text, declaration: atSchema }),
  z.strictObject({ kind: z.literal('unknown'), name: text, reason: text }),
])
export const guardSchema = z.strictObject({
  at: atSchema,
  expression: text,
  branch: z.enum(['then', 'else']),
})
export const siteSchema = z.strictObject({
  at: atSchema,
  owner: text,
  target: targetSchema,
  guards: z.array(guardSchema),
})
export const routeSchema = z.strictObject({
  site: z.int().nonnegative(),
  through: z.array(z.int().nonnegative()),
  state: z.enum(['candidate', 'excluded', 'unknown']),
  inputs: z.array(z.strictObject({ key: text, state: z.enum(['present', 'omitted', 'unknown']) })),
})
export const entrySchema = z.strictObject({
  id: exampleId,
  project: relativePath,
  entry: relativePath,
  export: text,
  summary: text,
  variants: z.array(slug).min(1),
  routes: z.array(routeSchema),
  incomplete: z.array(atSchema),
})
export const catalogSchema = z.strictObject({
  entries: z.array(entrySchema),
  sites: z.array(siteSchema),
  checks: z.array(checkSchema),
})
export const sectionLinksSchema = z.strictObject({
  key: slug.optional(),
  keywords: z.array(text),
  exampleRefs: z.array(exampleId),
  mentions: z.array(z.strictObject({ api: text, basis: z.enum(['explicit', 'import']), at: atSchema })),
})
export const sectionSchema = oldSection.extend({ links: sectionLinksSchema })
export const guideSchema = oldGuide.extend({ sections: z.array(sectionSchema).min(1) })
const current = legacy.extend({
  schemaVersion: z.literal(SCHEMA_VERSION),
  hash: text.regex(/^sha256:[a-f0-9]{64}$/),
  catalog: catalogSchema,
  guides: z.array(guideSchema),
})
export type CurrentIndex = z.infer<typeof current>
export type At = z.infer<typeof atSchema>
export type Catalog = z.infer<typeof catalogSchema>
export type Entry = z.infer<typeof entrySchema>
export type Site = z.infer<typeof siteSchema>
export type Route = z.infer<typeof routeSchema>
export type SectionLinks = z.infer<typeof sectionLinksSchema>
type LegacyIndex = z.infer<typeof legacy> & {
  guides: { sections: { links?: never }[] }[]
  catalog?: never
}
export type ApiIndex = LegacyIndex | CurrentIndex
export const currentSchema = current.superRefine((index, ctx) => {
  validateReferences(index, (subject, detail) =>
    ctx.addIssue({ code: 'custom', message: detail, path: [subject] }),
  )
})
export const indexSchema: z.ZodType<ApiIndex> = z.discriminatedUnion('schemaVersion', [
  legacy,
  currentSchema,
]) as z.ZodType<ApiIndex>
export type FunctionEntry = z.infer<typeof functionSchema>
export type TypeEntry = z.infer<typeof typeSchema>
export type MemberEntry = z.infer<typeof memberSchema>
export type ConstantEntry = z.infer<typeof constantSchema>
export type GuideEntry = Omit<z.infer<typeof oldGuide>, 'sections'> & {
  sections: (z.infer<typeof oldSection> & { links?: SectionLinks })[]
}
export type CurrentGuide = z.infer<typeof guideSchema>
export type ModuleEntry = z.infer<typeof moduleSchema>
export type IndexDiagnostic = z.infer<typeof diagnosticSchema>
export type Example = z.infer<typeof example>
export type SignatureEntry = z.infer<typeof signature>
