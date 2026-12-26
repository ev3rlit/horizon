import { err, issue, ok, type Result } from '../result.js'
import type { Inputs, Plan } from './plan.js'
import type { Context, Session } from './session.js'

export type Profile = Readonly<{
  runs: number
  /** Measured wall time. The first run includes warming up. */
  milliseconds: Readonly<{ first: number; median: number; slowest: number }>
  mode: Session['mode']
  /** Work done by one run. */
  statistics: ReturnType<Session['statistics']>
}>

/** Measure a plan with the given inputs. Every run opens its own execution, so
 * nothing carries over to the caller's worlds. */
export function profile<T, I extends Inputs>(
  plan: Plan<T, I>,
  context: Context<I>,
  { runs = 20 }: { runs?: number } = {},
): Result<Profile> {
  if (!Number.isSafeInteger(runs) || runs < 1)
    return err(issue('operation.profile', { phase: 'validation', path: ['runs'] }))
  const times: number[] = []
  let last: Pick<Profile, 'mode' | 'statistics'>
  for (let i = 0; i < runs; i++) {
    const start = performance.now()
    const opened = plan.open(context)
    times.push(performance.now() - start)
    if (!opened.ok) return opened
    last = { mode: opened.value.mode, statistics: opened.value.statistics() }
    opened.value.dispose()
  }
  const [first] = times
  times.sort((a, b) => a - b)
  return ok({
    runs,
    milliseconds: { first, median: times[runs >> 1], slowest: times[runs - 1] },
    ...last!,
  })
}
