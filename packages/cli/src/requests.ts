import { z } from 'zod'
import { passThrough, readFile } from './contracts.js'
import { readDocument, source } from './input.js'
import { commandSchema, name } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { preflight } from './service.js'

export const commands: Resource = {
  kind: 'command',
  summary: 'A saved Everlight protocol request',
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the target, arguments and permissions without running the saved operation',
      args: z.strictObject({ ...source, passThrough }),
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
        const report = await preflight(await readDocument(env, args), env, registry)
        return args.passThrough ? report.command : report
      },
    }),
  ],
}
