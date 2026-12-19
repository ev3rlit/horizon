import { z } from 'zod'
import { behaviorSchema, compileBehavior, compileDomain, errorSchema } from './core.js'
import { passThrough, readFile, runFile, state } from './contracts.js'
import { receipt } from './domains.js'
import { readDocument, readAuxiliary, source } from './input.js'
import { entityId, eventFields, observe, play, program } from './program.js'
import { checkCancelled, ObservedFailure, reject, text } from './protocol.js'
import { operation, type Operation, type Resource } from './registry.js'

const path = z.array(z.union([z.string(), z.number()]))
export const route = z.strictObject({
  cost: z.number(),
  waypoints: z.array(z.uint32()),
  passages: z.array(z.uint32()),
  commands: z.array(entityId),
})
export const behaviorDecision = z.strictObject({
  // Earlier 0.2.0 builds published decisions before routing was added.
  routes: z
    .array(z.union([z.strictObject({ path, route }), z.strictObject({ path, error: errorSchema })]))
    .optional(),
  entity: entityId,
  checks: z.array(z.strictObject({ path, matched: z.boolean() })),
  attempts: z.array(z.strictObject({ path, command: entityId, error: errorSchema.optional() })),
  receipt,
})
const linked = z.strictObject({ reads: z.array(z.string()), commands: z.array(entityId) })
const domain = text.describe('Domain with state and commands available to this behavior')
const input = z.strictObject({ ...source, domain, passThrough })
const simulation = z.strictObject({ ...play, domain }).omit({ data: true })

/** The engine owns matching, retries and effects. A detached simulation takes
 * exactly one decision after the replay has reached the requested instant. */
export function behaviorResource(runBehavior: Operation): Resource {
  return {
    kind: 'behavior',
    aliases: ['behaviors'],
    summary: 'A condition tree that selects a domain command',
    schemas: { behavior: behaviorSchema },
    operations: [
      ...(['validate', 'compile'] as const).map((verb) =>
        operation({
          ...readFile,
          verb,
          summary:
            verb === 'validate'
              ? 'Check all branches and list observed references and actions'
              : 'Link a behavior to its domain and return the checked declaration',
          args: input,
          result:
            verb === 'compile'
              ? behaviorSchema
              : z.union([behaviorSchema, linked.extend({ valid: z.literal(true) })]),
          async run({ env }, args) {
            const target = compileDomain(await readAuxiliary(env, args.domain, 'domain'))
            const plan = compileBehavior(await readDocument(env, args), target)
            return verb === 'compile' || args.passThrough
              ? plan.ir
              : { valid: true, reads: plan.reads, commands: plan.commands }
          },
        }),
      ),
      operation({
        ...runFile,
        verb: 'simulate',
        summary: 'Replay a domain, then choose and execute one behavior on a private simulation',
        args: simulation,
        result: linked.extend({
          kind: z.literal('behavior'),
          seed: z.uint32(),
          state,
          decision: behaviorDecision,
          ...eventFields,
        }),
        async run({ env }, args) {
          const { domain, file, stdin, inputFormat, ...playback } = args
          if (domain === '-')
            reject('input.conflict', ['arguments', 'domain'], '도메인에는 파일 경로를 사용하세요.')
          const target = await program(env, { file: domain, ...playback }, 'domain')
          if (target.kind !== 'domain')
            reject('input.kind', ['arguments', 'domain'], '도메인 선언이 필요합니다.')
          const plan = compileBehavior(
            await readDocument(env, { file, stdin, inputFormat }),
            target.domain,
          )
          const events = observe(args.trace)
          const { seed, inputs } = target
          const run = target.plan.prepare({ seed, inputs, ...events.observers })
          try {
            checkCancelled(env.signal)
            const advanced = run.tryAdvanceTo(target.at)
            const result = advanced.ok ? plan.connect(run).step() : advanced
            const report = {
              kind: 'behavior',
              seed,
              reads: plan.reads,
              commands: plan.commands,
              state: run.inspect(),
              ...events.report(),
            }
            if (!result.ok) throw new ObservedFailure(result.error, report)
            return { ...report, decision: result.value }
          } finally {
            run.dispose()
          }
        },
      }),
      runBehavior,
    ],
  }
}
