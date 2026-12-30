import { z } from 'zod'
import { animationSourceSchema } from '../animation/source.js'
import { id } from '../identifier.js'

// Bindings are valid Operation input names. Display labels and paths are never bindings.
const reserved = ['input', 'tick', 'seed', 'result', 'constructor', 'prototype']
// Keep the same reserved words in Zod and validators without regex lookahead.
const name = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .refine((key) => !reserved.includes(key))
  .meta({ not: { enum: reserved } })
const text = z.string().min(1)
const imports = z.record(name, text)
const ref = z.strictObject({ use: z.string().regex(/^[A-Za-z]\w{0,63}\.[A-Za-z]\w{0,63}$/) })
const control = z.strictObject({
  type: z.enum(['integer', 'number', 'length.mm', 'length.m', 'length.in', 'angle.deg', 'angle.rad']),
  label: text,
  min: z.int(),
  default: z.int(),
  max: z.int(),
  step: z.int().positive(),
  group: text.optional(),
  description: z.string().optional(),
  order: z.int().optional(),
  bounds: z.strictObject({ min: z.json().optional(), max: z.json().optional() }).optional(),
})
const values = z.record(name, z.int())
const preset = z.strictObject({ label: text, values })
const finish = z.strictObject({ binding: text, version: z.union([z.int().positive(), text]) })
const expressions = z.record(name, z.json())
const definition = z.strictObject({
  inputs: expressions,
  returns: z.json(),
  let: expressions.optional(),
  result: z.json(),
})
const constraint = z.strictObject({ id, check: z.json(), fields: z.array(name), message: text })
const group = z.strictObject({
  id,
  title: text,
  prototype: z.json(),
  sites: z.json(),
  inspectOrder: z.array(name).optional(),
  display: z
    .strictObject({
      meshByRole: z.record(id, text),
      instanceBySite: z.record(text, z.record(id, text)),
    })
    .optional(),
})
// The author supplies a definition together with the group that uses it.
export const modelPartSchema = group.extend({ id: name, definition })
export const projectAlias = name
const file = z.strictObject({ path: text, text: z.string() })
export const projectFilesSchema = z.strictObject({ entry: text, files: z.array(file).min(1).max(128) })
/** The envelope preserves original text. Only the package itself is canonical JSON. */
export const modelPackageSchema = projectFilesSchema.extend({
  kind: z.literal('modeling.package'),
  version: z.literal(1),
})
/** Shape validation leaves expression binding and dimension checks to compileModelProject. */
export const modelProjectSchema = z.strictObject({
  kind: z.literal('modeling.project'),
  version: z.literal(1),
  id,
  seed: z.int(),
  library: z.literal('workshop@4'),
  presentation: animationSourceSchema.optional(),
  lock: z.strictObject({
    vocabulary: z.literal('modeling.standard@1'),
    definitions: z.literal('everlight.modeling/4'),
    modules: z.record(text, z.string().regex(/^sha256:[a-f0-9]{64}$/)),
  }),
  imports: imports.optional(),
  inputs: z.record(name, z.union([control, ref])),
  values,
  presets: z.record(name, z.union([preset, ref])).optional(),
  finishes: z.record(name, z.union([finish, ref])).optional(),
  constraints: z.array(constraint).optional(),
  let: expressions.optional(),
  groups: z.array(group).min(1),
})
/** Pure definitions only. Files with a module tag cannot publish a scene or an effect. */
export const modelModuleSchema = z.strictObject({
  kind: z.literal('modeling.module'),
  version: z.literal(1),
  id,
  imports: imports.optional(),
  functions: z.record(name, definition).optional(),
  controls: z.record(name, control).optional(),
  presets: z.record(name, preset).optional(),
  finishes: z.record(name, finish).optional(),
})
export type ProjectRoot = z.infer<typeof modelProjectSchema>
export type ProjectModule = z.infer<typeof modelModuleSchema>
export type ProjectControl = z.infer<typeof control>
export type ProjectFile = Readonly<z.infer<typeof file>>
