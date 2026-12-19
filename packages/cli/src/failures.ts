import { z } from 'zod'
import {
  compileGame,
  compileNetworkResult,
  defineWorld,
  failureReportSchema,
  issue,
  type FailureReport,
  type GamePlan,
  type SourcePath,
} from './core.js'
import { assertSessionSource, readSession } from './checkpoints.js'
import { passThrough, readFile } from './contracts.js'
import { readSource, source, type Diagnose } from './input.js'
import { locationSchema } from './locations.js'
import { author, programSource, type Playback } from './program.js'
import { reject, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const span = locationSchema.pick({
  file: true,
  path: true,
  source: true,
  origin: true,
  match: true,
  start: true,
  end: true,
})

// The engine report contains possible paths, not observed errors. Return one
// source range per distinct path, including handlers and indirect writers.
function positions(report: FailureReport, diagnose: Diagnose) {
  const spans = new Map<string, z.output<typeof span>>()
  function add(path: SourcePath) {
    const key = JSON.stringify(path)
    if (spans.has(key)) return
    const { file, source, origin, match, start, end } = diagnose(issue('analysis.location', { path }))[0]
    spans.set(key, { path, source, match, start, end, ...(file && { file }), ...(origin && { origin }) })
  }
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
  return [...spans.values()]
}

// Read exactly one copy. In particular, inspecting a plan must never dispatch
// the first input, advance the clock or open a network authority.
async function inspectPlan(
  env: Environment,
  args: Playback,
  session?: string,
): Promise<{ plan: GamePlan; diagnose?: Diagnose }> {
  if (session) {
    const saved = await readSession(env, session)
    return { plan: compileGame(saved.value.checkpoint.game) }
  }
  const input = await readSource(env, args)
  const doc = input.value
  if (doc && typeof doc === 'object') {
    const kind = 'kind' in doc ? doc.kind : undefined
    if ('terrain' in doc || kind === 'network') {
      if (args.data || args.plugins)
        reject(
          'input.conflict',
          ['arguments', args.data ? 'data' : 'plugins'],
          '이미 연결된 게임을 포함하는 선언입니다.',
        )
      const plan = input.interpret((raw) => {
        if (kind === 'network') return unwrap(compileNetworkResult(raw)).game
        const score = defineWorld(raw).simulation
        if (!score) reject('world.simulation', ['simulation'], '분석할 게임이 없습니다.')
        return compileGame(score.game)
      })
      return { plan, diagnose: input.diagnose }
    }
  }
  return programSource(env, args, input)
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
