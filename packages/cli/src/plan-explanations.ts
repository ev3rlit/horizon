import { z } from 'zod'
import { explanationOptionsSchema, planExplanationSchema, type ExplanationOptions } from './core.js'
import { assertSessionSource } from './checkpoints.js'
import { readFile } from './contracts.js'
import { positionTable, locationSpan } from './locations.js'
import { author } from './program.js'
import { inspectPlan } from './plan-source.js'
import { reject, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

const args = z.strictObject({
  ...author,
  ...explanationOptionsSchema.omit({ topic: true }).shape,
  locations: z.boolean().describe('Map plan units and instructions to authoring ranges').optional(),
})
const result = z.union([
  planExplanationSchema,
  z.strictObject({ report: planExplanationSchema, locations: z.array(locationSpan) }),
])

export function explainOperation(topic: NonNullable<ExplanationOptions['topic']>, summary: string) {
  return operation({
    ...readFile,
    verb: 'explain',
    summary,
    session: 'optional',
    positional: ['file'],
    args,
    result,
    async run({ env, command }, args) {
      assertSessionSource(command)
      const session = command.context.session
      if (session && args.locations)
        reject(
          'input.conflict',
          ['arguments', 'locations'],
          '원문 위치를 찾으려면 파일 또는 표준 입력을 사용하세요.',
        )
      const { plan, diagnose } = await inspectPlan(env, args, session)
      const { unit, offset, limit } = args
      const report = unwrap(plan.explain({ topic, offset, limit, ...(unit && { unit }) }))
      if (!args.locations || !diagnose) return report
      const table = positionTable(diagnose)
      for (const row of report.units) {
        if (row.path.length) table.add(row.path)
        for (const instruction of row.instructions ?? []) table.add(instruction.path)
        for (const problem of row.failures ?? []) table.add(problem.path)
      }
      return { report, locations: table.entries() }
    },
  })
}
const plan = 'Inspect linked rules, storage, dependencies and commit boundaries without playing the game'
const dependencies = 'Find shared reads, writes and possible conflicts in the linked game'
const optimization = 'Explain applied and deferred optimizations'
export const planResources: Resource[] = [
  {
    kind: 'plan',
    aliases: ['plans'],
    summary: plan,
    schemas: { 'plan-explanation': planExplanationSchema },
    operations: [explainOperation('plan', plan)],
  },
  {
    kind: 'dependency',
    aliases: ['dependencies'],
    summary: dependencies,
    operations: [explainOperation('dependencies', dependencies)],
  },
  {
    kind: 'optimization',
    aliases: ['optimizations'],
    summary: optimization,
    operations: [explainOperation('optimization', optimization)],
  },
]
