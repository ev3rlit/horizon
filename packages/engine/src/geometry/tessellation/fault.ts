import { EngineFault, issue, type EngineIssue } from '../../result.js'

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
