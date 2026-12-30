import { EngineFault, type EngineIssue } from 'everlight-engine/result'
import { meshFault as fault } from 'everlight-engine/geometry'
export { fault }
export type FaultPath = readonly (string | number)[]
type Context = Readonly<Record<string, unknown>>

/** Throws what `fault` creates. The mistake was found while compiling unless `phase` says more. */
export function fail(
  reason: string,
  path: FaultPath,
  message: string,
  context: Context = {},
  phase: EngineIssue['phase'] = 'compile',
): never {
  throw fault(reason, path, message, context, phase)
}

/** Turns anything thrown into a fault. Known faults pass through. */
export const asFault = (error: unknown, reason: string): EngineFault =>
  error instanceof EngineFault
    ? error
    : fault(reason, [], error instanceof Error ? error.message : String(error))
