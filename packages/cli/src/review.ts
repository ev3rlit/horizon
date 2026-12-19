import { z } from 'zod'
import {
  declarationSource,
  languageTools,
  reviewer,
  type ReviewFailure,
  type Suggestion,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import { readDeclarationText } from './input.js'
import { locationSchema } from './locations.js'
import { author, elapsed, scenarioSources } from './program.js'
import { checkCancelled, LocatedFailure, text, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { saveInfo } from './saves.js'

const suggestion = z.strictObject({
  label: z.string(),
  kind: z.enum(['property', 'feature', 'value']),
  start: z.int().nonnegative(),
  end: z.int().nonnegative(),
  text: z.string(),
  required: z.boolean().optional(),
  detail: z.string().optional(),
  description: z.string().optional(),
}) satisfies z.ZodType<Suggestion>
const linked = z.strictObject({
  kind: z.enum(['world', 'game', 'scenario', 'domain', 'features', 'network', 'snapshot', 'save']),
  entities: z.int().nonnegative(),
  rules: z.int().nonnegative(),
  save: saveInfo.optional(),
})
function result<T extends { ok: true }>(value: T | ReviewFailure) {
  if (!value.ok) throw new LocatedFailure(value.error, value.locations)
  const { ok: _, ...report } = value
  return report
}

/** Supply unparsed text, preserving BOMs, duplicate keys, CRLF, and the exact
 * source that Studio's reviewer will select. Dispatch belongs to the core. */
export const sourceReview: Resource = {
  kind: 'source',
  aliases: ['declaration'],
  summary: 'Review game, composition, scenario, world, domain, network, snapshot or save text',
  operations: [
    operation({
      ...readFile,
      verb: 'complete',
      summary: 'Suggest edits for JSON or YAML at a UTF-16 offset, defaulting to the end',
      args: z.strictObject({
        ...author,
        offset: z
          .int()
          .nonnegative()
          .describe('Zero-based UTF-16 offset in the original text')
          .optional(),
      }),
      result: z.array(suggestion),
      async run({ env }, args) {
        const input = await readDeclarationText(env, args, { editing: true })
        const tools = languageTools(await scenarioSources(env, args.data))
        checkCancelled(env.signal)
        return unwrap(tools.complete(input, args.offset ?? input.text.length))
      },
    }),
    operation({
      ...readFile,
      verb: 'diagnose',
      summary: 'Return editor diagnostics for an in-progress declaration without running it',
      args: z.strictObject(author),
      result: z.strictObject({ valid: z.boolean(), diagnostics: z.array(locationSchema) }),
      async run({ env }, args) {
        const input = await readDeclarationText(env, args, { editing: true })
        const tools = languageTools(await scenarioSources(env, args.data))
        checkCancelled(env.signal)
        const diagnostics = tools.diagnostics(input)
        return { valid: diagnostics.length === 0, diagnostics }
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Detect and link a declaration without dispatching scheduled actions',
      args: z.strictObject({ ...author, passThrough }),
      result: z.union([linked.extend({ valid: z.literal(true) }), z.record(z.string(), z.json())]),
      async run({ env }, args) {
        const input = await readDeclarationText(env, args)
        const tools = reviewer(await scenarioSources(env, args.data))
        checkCancelled(env.signal)
        const doc = declarationSource(input.text, input.format, input.name)
        const report = result(tools.validate(doc))
        return args.passThrough ? unwrap(doc.read()) : { valid: true, ...report }
      },
    }),
    operation({
      verb: 'preview',
      effect: 'preview',
      permissions: ['read', 'filesystem', 'execute', 'preview'],
      summary: 'Preview a declaration in isolation and count outputs and recovered errors',
      args: z.strictObject({
        ...author,
        at: text.describe('Through elapsed seconds or a duration').optional(),
      }),
      result: linked.extend({
        time: z.number(),
        outputs: z.int().nonnegative(),
        recovered: z.int().nonnegative(),
      }),
      async run({ env }, args) {
        const through = args.at === undefined ? undefined : elapsed(args.at)
        const input = await readDeclarationText(env, args)
        const tools = reviewer(await scenarioSources(env, args.data))
        checkCancelled(env.signal)
        return result(tools.preview({ ...input, through }))
      },
    }),
  ],
}
