import { compileGame, compileNetworkResult, defineWorld, snapshotSchema, type GamePlan } from './core.js'
import { readSession, reference } from './checkpoints.js'
import { readSource, type Diagnose, type SourceDocument } from './input.js'
import { programSource, type Playback } from './program.js'
import { reject, unwrap, type Environment } from './protocol.js'

// Read exactly one copy. In particular, inspecting a plan must never dispatch
// the first input, advance the clock or open a network authority.
export async function inspectPlan(
  env: Environment,
  args: Playback,
  session?: string,
): Promise<{ plan: GamePlan; diagnose?: Diagnose; session?: ReturnType<typeof reference> }> {
  if (session) {
    const saved = await readSession(env, session)
    return {
      plan: compileGame(saved.value.checkpoint.game),
      session: reference(saved.value, saved.revision),
    }
  }
  return inspectPlanSource(env, args, await readSource(env, args))
}

export async function inspectPlanSource(
  env: Environment,
  args: Playback,
  input: SourceDocument,
): Promise<{ plan: GamePlan; diagnose?: Diagnose }> {
  const doc = input.value
  if (doc && typeof doc === 'object') {
    const kind = 'kind' in doc ? doc.kind : undefined
    if ('terrain' in doc || kind === 'network' || kind === 'everlight.snapshot') {
      if (args.data || args.plugins)
        reject(
          'input.conflict',
          ['arguments', args.data ? 'data' : 'plugins'],
          '이미 연결된 게임을 포함하는 선언입니다.',
        )
      const plan = input.interpret((raw) => {
        if (kind === 'network') return unwrap(compileNetworkResult(raw)).game
        if (kind === 'everlight.snapshot') return compileGame(snapshotSchema.parse(raw).game)
        const score = defineWorld(raw).simulation
        if (!score) reject('world.simulation', ['simulation'], '분석할 게임이 없습니다.')
        return compileGame(score.game)
      })
      const prefix = 'terrain' in doc ? ['simulation', 'game'] : ['game']
      return { plan, diagnose: input.diagnoseWith((path) => [...prefix, ...path]) }
    }
  }
  return programSource(env, args, input)
}
