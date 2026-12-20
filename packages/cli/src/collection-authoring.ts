import { z } from 'zod'
import { valuesSchema, valueTypeSchema } from './core.js'
import { array, map } from './core-collections.js'
import { passThrough, readFile } from './contracts.js'
import { readSource, source } from './input.js'
import { entityId } from './program.js'
import { operation, type Resource } from './registry.js'

// Project the two constructors' options into command schemas. The element and
// value use the engine's recursive type. Defaults, references and uniqueness
// constraints are resolved only when the containing game is linked.
const key = z
  .discriminatedUnion('type', [
    z.strictObject({ type: z.literal('string') }),
    z.strictObject({ type: z.literal('integer') }),
    z.strictObject({ type: z.literal('enum'), choices: z.array(entityId).min(1) }),
  ])
  .describe('Key type as JSON: string, integer or enum')
  .meta({ examples: [{ type: 'string' }] }) satisfies z.ZodType<Parameters<typeof map>[0]>
const options = {
  default: z
    .array(valuesSchema.shape.value)
    .describe('Initial array or list of key/value pairs as JSON')
    .optional(),
  maxLength: z.int().nonnegative().describe('Maximum number of entries').optional(),
  immutable: z.boolean().optional(),
  optional: z.boolean().optional(),
  nullable: z.boolean().optional(),
}
const list = {
  ...options,
  uniqueBy: entityId.describe('Unique property on each struct element').optional(),
}
const pairs = {
  ...options,
  key,
  uniqueValues: z.boolean().describe('Require distinct values as well as distinct keys').optional(),
}
const arrayType = z.strictObject({
  type: z.literal('array'),
  element: valueTypeSchema,
  ...list,
}) satisfies z.ZodType<ReturnType<typeof array>>
const mapType = z.strictObject({
  type: z.literal('map'),
  value: valueTypeSchema,
  ...pairs,
}) satisfies z.ZodType<ReturnType<typeof map>>

export const collectionResources: Resource[] = [
  {
    kind: 'array',
    aliases: ['arrays'],
    summary: 'An ordered collection type for a component or a field',
    schemas: { 'array-type': arrayType },
    operations: [
      operation({
        ...readFile,
        verb: 'create',
        summary: 'Wrap an element type in an array, optionally unique by a field',
        args: z.strictObject({ ...source, ...list, passThrough }),
        result: arrayType,
        async run({ env }, { file, stdin, inputFormat, passThrough: _, ...options }) {
          const input = await readSource(env, { file, stdin, inputFormat })
          return array(input.interpret(valueTypeSchema.parse), options)
        },
      }),
    ],
  },
  {
    kind: 'map',
    aliases: ['maps'],
    summary: 'A typed map represented by key and value pairs',
    schemas: { 'map-type': mapType },
    operations: [
      operation({
        ...readFile,
        verb: 'create',
        summary: 'Combine a JSON key type with a value type read from a declaration',
        args: z.strictObject({ ...source, ...pairs, passThrough }),
        result: mapType,
        async run({ env }, { file, stdin, inputFormat, key, passThrough: _, ...options }) {
          const input = await readSource(env, { file, stdin, inputFormat })
          return map(key, input.interpret(valueTypeSchema.parse), options)
        },
      }),
    ],
  },
]
