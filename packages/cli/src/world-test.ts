import { z } from 'zod'
import {
  compareReplays,
  compileScenario,
  EngineFault,
  evaluateIntent,
  intentSchema,
  replayFrames,
  verifyReplay,
  type Result,
} from './core.js'
import { runFile, verification } from './contracts.js'
import { worldTime, type WorldSource } from './headless.js'
import { readAuxiliary, readDocument, source } from './input.js'
import { intentReport, tested } from './intents.js'
import { author, play, scenarioSources } from './program.js'
import { ObservedFailure, reject, text } from './protocol.js'
import { operation } from './registry.js'

function value<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
const report = z.strictObject({ through: z.number(), verification, intent: intentReport.optional() })
export function testWorld(resolve: WorldSource) {
  return operation({
    ...runFile,
    verb: 'test',
    summary: 'Check replay determinism or compare every frame with a passing intent',
    args: z.strictObject({
      ...source,
      at: play.at,
      against: text.describe('Intent with the expected scenario and goals').optional(),
      data: author.data,
    }),
    result: report,
    async run({ env }, args) {
      const world = resolve(await readDocument(env, args))
      const score = world.simulation
      if (!score || score.enabled === false)
        reject('world.simulation', ['simulation'], '검사할 활성 게임이 없습니다.')
      const actual = { seed: world.seed, inputs: score.inputs }
      if (!args.against) {
        if (args.data) reject('input.conflict', ['arguments', 'data'], '비교할 의도를 지정하세요.')
        const through = worldTime(world, args.at)
        const recording = { ...actual, through }
        const verification = value(verifyReplay(score.game, recording))
        if (verification.interruptions || verification.errors) {
          for (const frame of replayFrames(score.game, recording)) {
            const issue = frame.error ?? frame.diagnostics[0]
            if (issue) throw new ObservedFailure(issue, { through, verification, frame })
          }
        }
        return { through, verification }
      }
      if (args.at) reject('input.conflict', ['arguments', 'at'], '비교 시각은 의도의 목표에서 읽습니다.')
      const intent = intentSchema.parse(await readAuxiliary(env, args.against, 'against'))
      const sources = await scenarioSources(env, args.data)
      const reference = tested(value(evaluateIntent(intent, sources)))
      const expected = compileScenario(intent.source, sources)
      const samples = intent.goals.map((goal) => expected.elapsedAt(goal.at))
      const through = Math.max(...samples)
      const duration = world.camera.at(-1)!.at
      if (through > duration)
        reject('world.duration', ['goals'], '목표 시각이 월드의 재생 구간을 초과합니다.', {
          duration,
          requested: through,
        })
      const { game, seed, inputs } = expected.ir
      const comparison = compareReplays(
        replayFrames(game, { samples, through, seed, inputs }),
        replayFrames(score.game, { samples, through, ...actual }),
      )
      return { through, verification: value(comparison), intent: reference }
    },
  })
}
