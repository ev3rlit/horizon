import { z } from 'zod'
import { reviewer, type ReviewFailure } from './core.js'
import { passThrough, readFile } from './contracts.js'
import { documentSource, readDeclarationText } from './input.js'
import { author, elapsed, scenarioSources } from './program.js'
import { checkCancelled, LocatedFailure, text } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { saveInfo } from './saves.js'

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
      verb: 'validate',
      summary: 'Detect and link a declaration without dispatching scheduled actions',
      args: z.strictObject({ ...author, passThrough }),
      result: z.union([linked.extend({ valid: z.literal(true) }), z.record(z.string(), z.json())]),
      async run({ env }, args) {
        const input = await readDeclarationText(env, args)
        const tools = reviewer(await scenarioSources(env, args.data))
        checkCancelled(env.signal)
        const report = result(tools.validate(input))
        return args.passThrough
          ? documentSource(input.text, input.name, input.format).value
          : { valid: true, ...report }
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
