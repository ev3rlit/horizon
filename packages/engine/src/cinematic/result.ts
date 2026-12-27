/** Domain diagnostics shared with the engine. @module */
import { err, issue, type Failure, type ErrorPhase, type ErrorContext } from '../result.js'
export { ok, type EngineIssue as Issue, type Result, type Failure } from '../result.js'

/** Reject a declaration or request without leaking a host exception through the port. */
export function fail(
  code: string,
  path: readonly (string | number)[] = [],
  context: Record<string, unknown> = {},
  phase: ErrorPhase = 'runtime',
): Failure {
  const name =
    code.includes('.') && (code.startsWith('cine.') || code.startsWith('world.')) ? code : 'cine.' + code
  let safe: ErrorContext = {}
  try {
    safe = JSON.parse(JSON.stringify(context))
  } catch {
    safe = { unavailable: true }
  }
  return err(
    issue(name, {
      kind: name === 'cine.cancelled' ? 'cancelled' : 'rejection',
      phase,
      path: [...path],
      context: safe,
    }),
  )
}
