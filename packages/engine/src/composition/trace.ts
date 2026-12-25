import { asIssue, EngineFault, issue, type SourcePath } from '../result.js'

// Errors that already point at the authored expression. An enclosing
// expression must not replace the innermost location.
const located = new WeakSet<EngineFault>()
export const isLocated = (error: unknown): error is EngineFault => located.has(error as EngineFault)

/** Attach the authored path to the first expression that failed. */
export function locate(error: unknown, path: SourcePath, phase: 'compile' | 'runtime'): EngineFault {
  if (isLocated(error)) return error
  const cause = asIssue(error, phase, 'operation.failed')
  const { kind, code, message, context } = cause
  const fault = new EngineFault(
    issue(code, { kind, phase, path, context, ...(message !== undefined && { message }), cause }),
  )
  located.add(fault)
  return fault
}

/** Record which row failed, outermost collection first. */
export function inRow(error: unknown, index: number): unknown {
  if (!isLocated(error)) return error
  const rows = (error.data.context.rows as number[] | undefined) ?? []
  const fault = new EngineFault({
    ...error.data,
    context: { ...error.data.context, rows: [index, ...rows] },
  })
  located.add(fault)
  return fault
}
