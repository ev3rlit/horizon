import { z } from 'zod'
import { projectSource } from './checkpoints.js'
import { runFile, passThrough } from './contracts.js'
import { identifiers } from './members.js'
import {
  entityId,
  completeOutputs,
  eventFields,
  exactPlay,
  atOrTick,
  observationLimit,
  requireEntity,
} from './program.js'
import { operation, type Resource } from './registry.js'

export const outputs: Resource = {
  kind: 'output',
  aliases: ['outputs'],
  summary: 'Committed game emissions in delivery order, optionally scoped to an entity',
  identifier: entityId,
  identifiers: identifiers((plan) => plan.ir.entities.map((row) => row.id)),
  operations: [
    operation({
      ...runFile,
      verb: 'get',
      id: 'optional',
      summary: 'Collect committed outputs from a replay or checkpoint without truncation',
      args: z.strictObject({ ...exactPlay, passThrough }).omit({ trace: true }),
      conditions: [atOrTick],
      result: eventFields.outputs.max(observationLimit),
      async run({ command, env }, args) {
        const id = command.resource.id
        const report = await projectSource(
          env,
          args,
          ({ ir }) => {
            if (id !== undefined) requireEntity(ir, id)
            return (run) => ({ time: run.time })
          },
          id,
        )
        return completeOutputs(report)
      },
    }),
  ],
}
