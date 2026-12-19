import { z } from 'zod'
import { errorCode, errorKind, errorPhase, issue, type Diagnostic, type SourcePath } from './core.js'
import type { Diagnose } from './input.js'

const path = z.array(z.union([z.string(), z.int().nonnegative()]))
const position = z.strictObject({
  line: z.int().positive(),
  column: z.int().positive(),
  offset: z.int().nonnegative(),
})
/** Portable shape for reading a saved response, checked against the public authoring API. */
export const locationSchema = z.strictObject({
  kind: errorKind,
  phase: errorPhase,
  code: errorCode,
  message: z.string().optional(),
  path,
  source: path,
  origin: path.optional(),
  match: z.enum(['exact', 'ancestor', 'generated', 'syntax']),
  start: position,
  end: position,
  parent: z.int().nonnegative().optional(),
  branch: z.int().nonnegative().optional(),
  validator: z.string().optional(),
  file: z.string().optional(),
}) satisfies z.ZodType<Diagnostic>

/** A combined document keeps the engine path, but the supplied subtree
 * belongs to a separate file. Resolve each schema issue independently. */
export function overlaidSource(main: Diagnose, prefix: SourcePath, supplied?: Diagnose): Diagnose {
  if (!supplied) return main
  return remapSource(main, supplied, (path) =>
    prefix.every((key, i) => path[i] === key) ? path.slice(prefix.length) : undefined,
  )
}

export function remapSource(
  main: Diagnose,
  supplied: Diagnose,
  project: (path: SourcePath) => SourcePath | undefined,
): Diagnose {
  return (error) =>
    main(error).map((item) => {
      const path = project(item.path)
      if (!path) return item
      const relative = issue(item.code, {
        kind: item.kind,
        phase: item.phase,
        path,
      })
      const { file, source, match, start, end } = supplied(relative)[0]
      return { ...item, file, source, match, start, end }
    })
}
