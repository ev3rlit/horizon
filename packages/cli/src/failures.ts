import { z } from 'zod'
import { failureReportSchema, type FailureReport } from './core.js'
import { assertSessionSource } from './checkpoints.js'
import { passThrough, readFile } from './contracts.js'
import { readSource, source, type Diagnose } from './input.js'
import { locationSpan as span, positionTable } from './locations.js'
import { author } from './program.js'
import { inspectPlan } from './plan-source.js'
import { reject, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

// The engine report contains possible paths, not observed errors. Return one
// source range per distinct path, including handlers and indirect writers.
function positions(report: FailureReport, diagnose: Diagnose) {
  const { add, entries } = positionTable(diagnose)
  for (const rule of report.rules) {
    add(rule.path)
    for (const routes of [rule.handled, rule.unhandled]) {
      for (const route of routes) {
        add(route.path)
        if (route.via) add(route.via.path)
      }
    }
    for (const route of rule.handled) add(route.handler)
  }
  return entries()
}

export const failures: Resource = {
  kind: 'failure',
  aliases: ['failures'],
  summary: 'Possible game failure routes and their local handlers',
  schemas: { failures: failureReportSchema },
  async identifiers({ env, file, plugins, data, session }) {
    if (!file && !session) return []
    const { plan } = await inspectPlan(env, { file, plugins, data }, session)
    return plan.graph.rules.map((row) => row.id)
  },
  operations: [
    operation({
      ...readFile,
      verb: 'explain',
      id: 'optional',
      session: 'optional',
      summary: 'Trace possible failure and recovery paths for all rules or one compiled rule ID',
      args: z.strictObject({
        ...author,
        locations: z.boolean().describe('Include source ranges for a declaration file').optional(),
        passThrough,
      }),
      result: z.union([
        failureReportSchema,
        z.strictObject({ report: failureReportSchema, locations: z.array(span) }),
      ]),
      async run({ env, command }, args) {
        assertSessionSource(command)
        const session = command.context.session
        if (args.locations && (session || args.passThrough))
          reject(
            'input.conflict',
            ['arguments', 'locations'],
            '원문 위치는 파일 또는 표준 입력의 일반 분석 결과에서만 확인할 수 있습니다.',
          )
        const { plan, diagnose } = await inspectPlan(env, args, session)
        const report = unwrap(plan.failurePaths(command.resource.id))
        return args.locations && diagnose ? { report, locations: positions(report, diagnose) } : report
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check a saved analysis document against the engine report schema',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        failureReportSchema,
        z.strictObject({ valid: z.literal(true), rules: z.int().nonnegative() }),
      ]),
      async run({ env }, args) {
        const report = (await readSource(env, args)).interpret(failureReportSchema.parse)
        return args.passThrough ? report : { valid: true, rules: report.rules.length }
      },
    }),
  ],
}
