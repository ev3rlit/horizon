import { EngineFault, issue, type EngineIssue } from '../engine'

export type Path = readonly (string | number)[]
export type Place = Readonly<{ line: number; column: number }>

/** Where a piece of WGSL comes from: which module, and where that module is declared. */
export type Origin = Readonly<{
  id: string
  path: Path
  /** Lines the linker put before the text the author wrote. */
  skip?: number
}>

/** Stops with an error about the document or the program made from it. */
export function fail(
  reason: string,
  path: Path,
  message: string,
  context: EngineIssue['context'] = {},
): never {
  throw new EngineFault(
    issue(`render.${reason}`, {
      kind: 'rejection',
      phase: 'compile',
      path: [...path],
      message,
      context,
    }),
  )
}

/** Stops with an error about a place in shader text. */
export function failAt(
  reason: string,
  origin: Origin,
  at: Place,
  message: string,
  context: EngineIssue['context'] = {},
): never {
  const line = Math.max(1, at.line - (origin.skip ?? 0))
  fail(reason, origin.path, `${origin.id}:${line}:${at.column} ${message}`, {
    module: origin.id,
    line,
    column: at.column,
    ...context,
  })
}
