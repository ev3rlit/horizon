import { compileGame, compileNetworkResult, defineWorld, type GamePlan } from './core.js'
import { readSession } from './checkpoints.js'
import { readSource, type Diagnose } from './input.js'
import { programSource, type Playback } from './program.js'
import { reject, unwrap, type Environment } from './protocol.js'

// Read exactly one copy. In particular, inspecting a plan must never dispatch
// the first input, advance the clock or open a network authority.
export async function inspectPlan(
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
