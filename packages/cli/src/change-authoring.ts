import { z } from 'zod'
import { changeSchema, initialChangeSchema, signalKeySchema } from './core.js'
import { atRevision, changes, requireLink, store } from './core-changes.js'
import { fieldRef } from './field-address.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source } from './input.js'
import { orderedParts } from './ordered-parts.js'
import { entityId } from './program.js'
import { inputFile } from './protocol.js'
import { operation } from './registry.js'

const parts = orderedParts(changeSchema.element, changeSchema)

// Keep each declaration composable. Only the session's simulation can
// resolve owners, check storage types and decide if the whole edit commits.
export const changeRecipes = [
  operation({
    verb: 'create',
    effect: 'read',
    permissions: ['read'],
    argumentPermissions: { file: ['filesystem'], stdin: ['filesystem'] },
    summary: 'Group changes, require a relation or replace one stored field at a structure revision',
    args: z.strictObject({
      ...source,
      requireLink: entityId
        .describe('Required relation or inverse role at the start of the edit')
        .optional(),
      from: entityId.describe('Starting entity of the required relation').optional(),
      to: entityId.describe('Expected entity reached through this role').optional(),
      store: signalKeySchema
        .describe('Entity.component with an optional field path')
        .optional()
        .meta({ examples: ['Sword.Stock.labels'] }),
      value: initialChangeSchema.shape.value.describe('Replacement field value as JSON').optional(),
      atRevision: z.uint32().positive().describe('Require this engine structure revision').optional(),
      passThrough,
    }),
    conditions: [
      {
        when: 'store',
        then: { require: ['value'], exclude: ['file', 'stdin', 'inputFormat'] },
        otherwise: { oneOf: ['file', 'stdin', 'requireLink'], exclude: ['value'] },
      },
      {
        when: 'requireLink',
        then: { require: ['from', 'to'], exclude: ['store', 'inputFormat'] },
        otherwise: { exclude: ['from', 'to'] },
      },
    ],
    result: changeSchema,
    async run({ env }, args) {
      const guard = args.atRevision === undefined ? [] : [atRevision(args.atRevision)]
      if (args.requireLink) return changes(guard, requireLink(args.from!, args.requireLink, args.to!))
      if (args.store && args.value !== undefined)
        return changes(guard, store(fieldRef(args.store), args.value))
      return changes(guard, parts.read(await readSource(env, args)))
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Concatenate changes, event batches and change lists in order',
    args: z.strictObject({
      ...source,
      with: inputFile('Second change or list (- for stdin)'),
      passThrough,
    }),
    result: changeSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const left = parts.read(await readSource(files, args))
      const right = parts.read(await readOperand(files, args.with, 'with'))
      return changes(left, right)
    },
  }),
]
