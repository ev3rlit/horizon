import { EngineFault, issue, type EngineIssue } from '../engine'

export type FaultPath = readonly (string | number)[]
type Context = Readonly<Record<string, unknown>>

/** Creates an `EngineFault` with the code `render.<reason>` and a path into the document, the
 * world or the options that are wrong. */
export const fault = (
  reason: string,
  path: FaultPath,
  message: string,
  context: Context = {},
  phase: EngineIssue['phase'] = 'validation',
): EngineFault =>
  new EngineFault(
    issue(`render.${reason}`, {
      kind: 'rejection',
      phase,
      path: [...path],
      message,
      // Contexts must be JSON, and declarations leave optional fields undefined.
      context: JSON.parse(JSON.stringify(context)) as EngineIssue['context'],
    }),
  )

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
