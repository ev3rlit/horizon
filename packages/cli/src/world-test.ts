import { z } from 'zod'
import {
  compareReplays,
  compileScenario,
  evaluateIntent,
  intentSchema,
  replayFrames,
  verifyReplay,
} from './core.js'
import { runFile, verification } from './contracts.js'
import { worldDocument, type WorldSource } from './headless.js'
import { cameraConditions, cameraFields, selectedFrame, worldTime } from './camera-frame.js'
import { readOperand, readSource, source, located } from './input.js'
import { intentInput, intentReport, tested } from './intents.js'
import { author, scenarioSources } from './program.js'
import { ObservedFailure, reject, inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

const report = z.strictObject({ through: z.number(), verification, intent: intentReport.optional() })
export function testWorld(resolve: WorldSource = worldDocument) {
  return operation({
    ...runFile,
    verb: 'test',
    summary: 'Check replay determinism or compare every frame with a passing intent',
    args: z.strictObject({
      ...source,
      ...cameraFields,
      against: inputFile('Intent with the expected scenario and goals (- for stdin)').optional(),
      data: author.data,
      plugins: author.plugins,
    }),
    conditions: [
      ...cameraConditions,
      { when: 'against', then: { exclude: ['at', 'frame', 'bookmark'] } },
    ],
    result: report,
    async run({ env }, args) {
      const input = await readSource(env, args)
      const { world, diagnose } = resolve(input)
      const score = world.simulation
      if (!score || score.enabled === false)
        reject('world.simulation', ['simulation'], '검사할 활성 게임이 없습니다.')
      const actual = { seed: world.seed, inputs: score.inputs }
      if (!args.against) {
        if (args.plugins) reject('input.conflict', ['arguments', 'plugins'], '비교할 의도를 지정하세요.')
        if (args.data) reject('input.conflict', ['arguments', 'data'], '비교할 의도를 지정하세요.')
        const through = selectedFrame(world, args)?.time ?? worldTime(world, args.at)
        const recording = { ...actual, through }
        const verification = located(diagnose, () => unwrap(verifyReplay(score.game, recording)))
        if (verification.interruptions || verification.errors) {
          for (const frame of replayFrames(score.game, recording)) {
            const issue = frame.error ?? frame.diagnostics[0]
            if (issue)
              throw new ObservedFailure(issue, { through, verification, frame }, diagnose(issue))
          }
        }
        return { through, verification }
      }
      const doc = intentInput(await readOperand(env, args.against, 'against'))
      const intent = doc.interpret(intentSchema.parse)
      const sources = { ...(await scenarioSources(env, args)), traceSource: doc.traceSource }
      const reference = doc.interpret(() => tested(unwrap(evaluateIntent(intent, sources))))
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
      return { through, verification: unwrap(comparison), intent: reference }
    },
  })
}
