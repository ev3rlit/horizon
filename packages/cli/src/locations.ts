import { z } from 'zod'
import {
  diagnosticPage,
  sourceSpanSchema,
  referenceSiteSchema,
  errorCode,
  errorKind,
  errorPhase,
  errorSchema,
  issue,
  type Diagnostic,
  type SourcePath,
} from './core.js'
import { captured } from './core-rules.js'
import type { Diagnose, SourceDocument } from './input.js'

export function featureOrigins(
  base: SourceDocument,
  original: (path: SourcePath) => { doc: SourceDocument; path: SourcePath } | undefined,
): Diagnose {
  const entries = mapSources(base.diagnose, (path) => {
    const site = original(path)
    if (site) return { diagnose: site.doc.diagnose, path: site.path }
  })
  return (error) => {
    const site = original(error.path)
    if (!site) return []
    // Feature causes use paths relative to the invocation's options. Let the
    // engine locate the entire tree at once, keeping each executable path.
    if (error.code === 'feature.expand' || error.code === 'feature.assemble')
      return site.doc
        .diagnose({ ...error, path: site.path })
        .map((item, i) => (i === 0 ? { ...item, path: error.path } : item))
    return entries(error)
  }
}

const path = sourceSpanSchema.shape.source
/** Portable shape for reading a saved response, checked against the public authoring API. */
export const locationSchema = sourceSpanSchema.extend({
  kind: errorKind,
  phase: errorPhase,
  code: errorCode,
  message: z.string().optional(),
  path,
  origin: path.optional(),
  details: (captured?.schema ?? z.never()).optional(),
  reference: referenceSiteSchema.optional(),
  referenceIncomplete: z.literal(true).optional(),
  projectionError: errorSchema.optional(),
  match: z.enum(['exact', 'ancestor', 'generated', 'syntax']),
  parent: z.int().nonnegative().optional(),
  branch: z.int().nonnegative().optional(),
  validator: z.string().optional(),
  omitted: z.int().positive().optional(),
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
      // Reuse a projected address. An ordinary cause can have the same
      // relative path but still need a new base in this document.
      if (
        item.match === 'generated' &&
        diagnose === main &&
        path.length === item.path.length &&
        path.every((key, i) => key === item.path[i])
      )
        return item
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

export const locationSpan = locationSchema.pick({
  file: true,
  path: true,
  source: true,
  origin: true,
  match: true,
  start: true,
  end: true,
})

export function positionTable(diagnose: Diagnose) {
  const spans = new Map<string, z.output<typeof locationSpan>>()
  function add(path: SourcePath) {
    const key = JSON.stringify(path)
    if (spans.has(key)) return
    const at = diagnose(issue('analysis.location', { path }))[0]
    if (!at) return
    const { file, source, origin, match, start, end } = at
    spans.set(key, { path, source, match, start, end, ...(file && { file }), ...(origin && { origin }) })
  }
  return { add, entries: () => [...spans.values()] }
}
