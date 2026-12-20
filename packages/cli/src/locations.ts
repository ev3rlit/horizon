import { z } from 'zod'
import {
  diagnosticPage,
  errorCode,
  errorKind,
  errorPhase,
  errorSchema,
  issue,
  type Diagnostic,
  type SourcePath,
} from './core.js'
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
  projectionError: errorSchema.optional(),
  match: z.enum(['exact', 'ancestor', 'generated', 'syntax']),
  start: position,
  end: position,
  parent: z.int().nonnegative().optional(),
  branch: z.int().nonnegative().optional(),
  validator: z.string().optional(),
  omitted: z.int().positive().optional(),
  file: z.string().optional(),
}) satisfies z.ZodType<Diagnostic>

export const locationSummary = z.strictObject({
  total: z.int().positive(),
  causes: z.int().nonnegative(),
  omitted: z.int().positive(),
})
export function displayLocations(locations: readonly Diagnostic[]) {
  const { entries, total, causes, omitted } = diagnosticPage(locations)
  return { entries, ...(omitted > 0 && { locationSummary: { total, causes, omitted } }) }
}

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
  return mapSources(main, (path) => {
    const target = project(path)
    return target && { diagnose: supplied, path: target }
  })
}

/** The rows of a single engine issue can belong to different input files.
 * Preserve issue paths, validators and cause/branch ordering. */
export function mapSources(
  main: Diagnose,
  locate: (path: SourcePath) => { diagnose: Diagnose; path: SourcePath; ancestor?: boolean } | undefined,
): Diagnose {
  return (error) =>
    main(error).map((item) => {
      const target = locate(item.path)
      if (!target) return item
      const { path, diagnose } = target
      // Reuse the complete diagnostic when no address changed. A second
      // pass would run a feature projector twice and drop the cause context.
      if (
        diagnose === main &&
        path.length === item.path.length &&
        path.every((key, i) => key === item.path[i])
      )
        return target.ancestor && item.match === 'exact' ? { ...item, match: 'ancestor' as const } : item
      const relative = issue(item.code, {
        kind: item.kind,
        phase: item.phase,
        path,
      })
      const { file, source, match: found, start, end, origin, projectionError } = diagnose(relative)[0]
      const match = target.ancestor && found === 'exact' ? ('ancestor' as const) : found
      const { origin: _, projectionError: _previous, ...original } = item
      return {
        ...original,
        file,
        source,
        match,
        start,
        end,
        ...(origin && { origin }),
        ...(projectionError && { projectionError }),
      }
    })
}
