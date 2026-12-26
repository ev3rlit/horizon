import { z } from 'zod'

/** The index is build output. Every field is read from the sources, so nothing
 * here may be written by hand. Fields that could not be read stay absent. */
export const SCHEMA_VERSION = 2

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
export const sectionSchema = z.strictObject({
  title: text,
  level: z.int().min(1).max(6),
  line: z.int().positive(),
  /** Markdown below the heading, up to the next one. */
  text: z.string(),
  /** Public paths whose names appear in this section's code. */
  uses: z.array(text),
})
export const guideSchema = z.strictObject({
  /** Path below `docs/guides` without its extension. */
  id: text,
  topic: text,
  title: text,
  summary: text.optional(),
  file: text,
  sections: z.array(sectionSchema).min(1),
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
export const indexSchema = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  typescript: text,
  packages: z.array(z.strictObject({ name: text, version: text.optional() })),
  modules: z.array(moduleSchema),
  functions: z.array(functionSchema),
  types: z.array(typeSchema),
  constants: z.array(constantSchema),
  guides: z.array(guideSchema),
  diagnostics: z.array(diagnosticSchema),
  hash: text,
})
export type ApiIndex = z.infer<typeof indexSchema>
export type FunctionEntry = z.infer<typeof functionSchema>
export type TypeEntry = z.infer<typeof typeSchema>
export type MemberEntry = z.infer<typeof memberSchema>
export type ConstantEntry = z.infer<typeof constantSchema>
export type GuideEntry = z.infer<typeof guideSchema>
export type ModuleEntry = z.infer<typeof moduleSchema>
export type IndexDiagnostic = z.infer<typeof diagnosticSchema>
export type Example = z.infer<typeof example>
export type SignatureEntry = z.infer<typeof signature>
