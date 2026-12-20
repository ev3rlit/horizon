import { compileGame, type GamePlan, type Simulation } from './core.js'
import { assertSessionSource, inspectSession, projectSource, reference } from './checkpoints.js'
import { comparisonInputs, inputPath, readOperand } from './input.js'
import { inspectPlan } from './plan-source.js'
import { withTick, type Playback } from './program.js'
import type { Call } from './registry.js'

/** Explanations read a plan alone. A query binds to that same plan before
 * advancing a private simulation or observing an existing session. */
export async function observationSource(
  { command, env }: Call,
  args: Playback,
  file: string,
  key: 'expression' | 'signal',
) {
  assertSessionSource(command)
  const session = command.context.session
  if (!session) inputPath(args)
  const files = comparisonInputs(env)
  const input = await readOperand(files, file, key)
  async function query<T extends object>(bind: (plan: GamePlan) => (run: Simulation) => T) {
    if (session)
      return inspectSession(files, session, (run, doc, revision) => ({
        ...bind(compileGame(run.ir))(run),
        session: reference(doc, revision),
      }))
    const { observation, tick } = await projectSource(files, args, ({ ir }, program) => {
      const view = bind(program?.plan ?? compileGame(ir))
      return (run) => ({ observation: view(run) })
    })
    return withTick(observation, tick)
  }
  return { input, inspect: () => inspectPlan(files, args, session), query }
}
