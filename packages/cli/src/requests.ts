import { z } from 'zod'
import { passThrough, readFile } from './contracts.js'
import { asIssue, type EngineIssue } from './core.js'
import { readSource, source, type SourceDocument } from './input.js'
import { commandSchema, LocatedFailure, name } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { preflight } from './service.js'

// A permission, stream or format failure belongs to the host, not the
// declaration. Only named request fields can be attributed to this text.
export function requestLocations(input: SourceDocument, error: EngineIssue) {
  const key = error.path[0]
  if (typeof key === 'string' && Object.hasOwn(commandSchema.shape, key)) return input.diagnose(error)
  return []
}

export const commands: Resource = {
  kind: 'command',
  summary: 'A saved Everlight protocol request',
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the target, arguments and permissions without running the saved operation',
      args: z.strictObject({
        ...source,
        passThrough,
        locations: z
          .boolean()
          .describe('Include source ranges for invalid saved request fields')
          .optional(),
      }),
      result: z.union([
        commandSchema,
        z.strictObject({
          valid: z.literal(true),
          command: commandSchema,
          effect: name,
          permissions: z.array(name),
        }),
      ]),
      async run({ env, registry }, args) {
        const input = await readSource(env, args)
        const report = await preflight(input.value, env, registry).catch((error: unknown) => {
          // This error belongs to the nested command, even when its caller
          // hasn't requested ranges. Do not attach it to an outer envelope.
          if (error instanceof LocatedFailure) throw error
          const issue = asIssue(error, 'validation', 'command.invalid')
          const ranges =
            args.locations &&
            (issue.code === 'schema.invalid' ? input.diagnose(issue) : requestLocations(input, issue))
          throw new LocatedFailure(issue, ranges && ranges.length ? ranges : undefined)
        })
        return args.passThrough ? report.command : report
      },
    }),
  ],
}
