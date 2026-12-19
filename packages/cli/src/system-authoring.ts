import { z } from 'zod'
import { dynamic, gameSchema, matching, systemResult } from './core.js'
import { passThrough, readFile } from './contracts.js'
import { readOperand, readSource, source, type SourceDocument } from './input.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

const system = gameSchema.shape.systems.element
const { id, query, rules } = system.shape
const rule = rules.element
export const systemSchemas = { system, rule }

function readRules(doc: SourceDocument, initial: boolean) {
  return doc.interpret((value) => {
    if (!Array.isArray(value)) return [rule.parse(value)]
    // An empty addition is the identity. A standalone system needs at least one rule.
    return (initial ? rules : z.array(rule)).parse(value)
  })
}

function assemble(id: string, keys: string[], rows: z.output<typeof rules>, allowEmpty?: boolean) {
  const value = unwrap(systemResult(id, matching(...keys), rows))
  if (allowEmpty) return dynamic(value)
  return allowEmpty === false ? { ...value, allowEmpty: false } : value
}

export const systemRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    summary: 'Declare rules for entities matching every component in the query',
    args: z.strictObject({
      ...source,
      query: query.describe('JSON array of required component IDs'),
      allowEmpty: z
        .boolean()
        .describe('Allow the first matching entity to arrive after linking')
        .optional(),
      passThrough,
    }),
    result: system,
    async run({ env, command }, args) {
      const body = readRules(await readSource(env, args), true)
      return assemble(command.resource.id!, args.query, body, args.allowEmpty)
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    id: 'required',
    summary: 'Append rules to a system, keeping its query and empty-match policy',
    args: z.strictObject({
      ...source,
      with: inputFile('Rule or ordered list of rules (- for stdin)'),
      passThrough,
    }),
    result: system,
    async run({ env, command }, args) {
      const base = (await readSource(env, args)).interpret(system.parse)
      const additions = readRules(await readOperand(env, args.with, 'with'), false)
      return assemble(command.resource.id!, base.query, [...base.rules, ...additions], base.allowEmpty)
    },
  }),
  operation({
    ...readFile,
    verb: 'validate',
    summary: 'Validate one system declaration before linking it to a game',
    args: z.strictObject({ ...source, passThrough }),
    result: z.union([
      system,
      z.strictObject({ valid: z.literal(true), id, query, rules: z.int(), allowEmpty: z.boolean() }),
    ]),
    async run({ env }, args) {
      const value = (await readSource(env, args)).interpret(system.parse)
      return args.passThrough
        ? value
        : {
            valid: true,
            id: value.id,
            query: value.query,
            rules: value.rules.length,
            allowEmpty: value.allowEmpty ?? false,
          }
    },
  }),
]
