import { z } from 'zod'
import { sourceText, lineIndex } from './source-text.js'
import {
  attempt,
  EngineFault,
  issue,
  readIssue,
  errorDetails,
  type ErrorDetails,
  type EngineIssue,
  type Result,
  type SourcePath,
} from './result.js'
import type { TraceSource } from './composition/library.js'
import { referenceMessage, referenceReport, type ReferenceSite } from './composition/reference-report.js'
import { parallelReport } from './composition/parallel.js'
import { freeze } from './declarations.js'
import { checkedPath, resolveOrigin } from './origin.js'

const positionSchema = z.strictObject({
  line: z.int().positive(),
  column: z.int().positive(),
  offset: z.int().nonnegative(),
})
/** Path actually present in the source. Offsets use UTF-16 and the end is exclusive. */
export const sourceSpanSchema = z.strictObject({
  source: z.array(z.union([z.string(), z.int().nonnegative()])),
  start: positionSchema,
  end: positionSchema,
  file: z.string().optional(),
})
export type SourcePosition = z.infer<typeof positionSchema>
export type SourceSpan = Readonly<z.infer<typeof sourceSpanSchema>>
export type Diagnostic = SourceSpan &
  Pick<EngineIssue, 'kind' | 'phase' | 'code' | 'message' | 'path'> & {
    origin?: SourcePath
    projectionError?: EngineIssue
    details?: ErrorDetails
    reference?: ReferenceSite
    referenceIncomplete?: true
    match: 'exact' | 'ancestor' | 'generated' | 'syntax'
    parent?: number
    branch?: number
    validator?: string
    /** Further issues beyond the detail limit, on the first entry only. */
    omitted?: number
  }

const details = z.array(
  z.object({
    code: z.string(),
    message: z.string(),
    path: z.array(z.union([z.string(), z.int().nonnegative()])),
  }),
)
const samePath = (a: SourcePath, b: SourcePath) =>
  a.length === b.length && a.every((value, i) => value === b[i])

/** Option errors are relative to a call's options. Evaluation errors
 * name a parameter or the whole operation. The absolute path belongs
 * only to diagnostic navigation and never changes the local cause. */
function operationOrigin({ code, phase, context, cause, path }: EngineIssue) {
  if (
    !cause ||
    typeof context.operation !== 'string' ||
    typeof context.version !== 'number' ||
    (cause.code !== code && code !== 'operation.contract')
  )
    return
  const prefix = path.length - cause.path.length
  if (
    phase === 'compile' &&
    path[prefix - 1] === 'options' &&
    samePath(path.slice(prefix), cause.path)
  ) {
    return (relative: SourcePath) => [...path.slice(0, prefix), ...relative]
  }
  const index = context.argument
  const site =
    typeof index === 'number' && Number.isSafeInteger(index) && index >= 0
      ? [...path, 'args', index]
      : path
  return () => site
}

/** Use a separate source for each compilation. The interpreter receives only
 * the parsed document, the runtime and its snapshots never retain source text. */
export function declarationSource(text: string, format: 'json' | 'yaml', file?: string) {
  const parser = sourceText(text, format)
  const document = attempt(parser.read, 'validation', 'declaration.invalid')
  type CallSite = { origin: SourcePath; project?: (path: SourcePath) => SourcePath }
  const calls: { entities: CallSite[]; systems: CallSite[] } = { entities: [], systems: [] }
  const trace: TraceSource = (group, index, origin, project) => {
    calls[group][index] = { origin: [...origin], project }
  }
  let position: ReturnType<typeof lineIndex> | undefined

  /** Successful declarations can link back to exact authoring locations too.
   * A missing value never silently selects an ancestor. */
  function span(path: SourcePath): Result<SourceSpan> {
    if (!document.ok) return document
    return attempt(
      () => {
        const source = checkedPath(path)
        const range = parser.range(source)
        if (!range)
          throw new EngineFault(
            issue('source.missing', { kind: 'rejection', phase: 'validation', path: source }),
          )
        position ??= lineIndex(text)
        return freeze({
          source,
          start: position(range[0]),
          end: position(range[1]),
          ...(file !== undefined && { file }),
        })
      },
      'validation',
      'source.invalidPath',
    )
  }

  function locate(path: SourcePath, base: SourcePath, project?: (path: SourcePath) => SourcePath) {
    position ??= lineIndex(text)
    if (!document.ok) {
      const [start, end] = parser.invalid()
      return { match: 'syntax' as const, source: [], start: position(start), end: position(end) }
    }
    const [group, index] = path
    let origin: SourcePath | undefined
    let projectionError: EngineIssue | undefined
    let source = [...base, ...path]
    if (!base.length && group === 'inputs' && Array.isArray(document.value)) source = path.slice(1)
    // Snapshot consistency checks report paths relative to the snapshot.
    // Keep envelope fields and already-qualified schema paths at the root.
    if (
      !base.length &&
      typeof group === 'string' &&
      document.value &&
      typeof document.value === 'object' &&
      'kind' in document.value &&
      (document.value.kind === 'everlight.save' || document.value.kind === 'everlight.room') &&
      !parser.range([group]) &&
      parser.range(['snapshot', group])
    )
      source = ['snapshot', ...path]
    if (!base.length && (group === 'entities' || group === 'systems') && typeof index === 'number') {
      const site = calls[group][index]
      const map = project ?? site?.project
      if (map || site) {
        const located = resolveOrigin(path, site?.origin ?? path, map)
        origin = located.origin
        projectionError = located.projectionError
      }
      if (origin) source = [...origin]
      else if (!parser.range([group])) {
        for (const prefix of [['game'], ['simulation', 'game'], ['snapshot', 'game']]) {
          if (parser.range([...prefix, group])) {
            source = [...prefix, ...path]
            break
          }
        }
      }
    } else if (!base.length && project) {
      // External inputs can live in a separate file with a different root.
      // Preserve built-in lookup rules when the mapper declines the path.
      const located = resolveOrigin(path, path, project)
      projectionError = located.projectionError
      if (!samePath(located.origin, path)) {
        origin = located.origin
        source = [...origin]
      }
    }
    let match: Diagnostic['match'] = origin ? 'generated' : 'exact'
    let range = parser.range(source)
    while (!range && source.length) {
      if (!origin) match = 'ancestor'
      source.pop()
      range = parser.range(source)
    }
    const [start, end] = range ?? [0, 0]
    return {
      match,
      source,
      ...(origin && { origin }),
      ...(projectionError && { projectionError }),
      start: position(start),
      end: position(end),
    }
  }

  /** Optionally project executable and input paths to their authoring declarations.
   * Keep the executable path intact for replay and machine diagnostics. */
  function collect(
    value: EngineIssue,
    project?: (path: SourcePath) => SourcePath,
  ): readonly Diagnostic[] {
    const out: Diagnostic[] = []
    function visit(
      problem: EngineIssue,
      base: SourcePath,
      parent?: number,
      branch?: number,
      address?: (relative: SourcePath) => SourcePath,
    ) {
      const { code, kind, phase, path, message, cause } = problem
      const at = out.length
      const observations = problem.context.details === undefined ? undefined : errorDetails(problem)
      const schema = code === 'schema.invalid' || code === 'operation.options'
      const references = code === 'composition.invalid' ? referenceReport(problem) : undefined
      const add = (
        path: SourcePath,
        message?: string,
        validator?: string,
        reference?: ReferenceSite,
      ) => {
        const omitted = references?.omitted ?? problem.context.omittedIssues
        const partial = at === out.length && references?.complete === false
        if (partial) message = (message ?? code) + ' (검사 한도에 도달해 일부 참조만 확인했습니다.)'
        out.push({
          ...(at === out.length &&
            (schema || references) &&
            typeof omitted === 'number' &&
            omitted > 0 &&
            Number.isSafeInteger(omitted) && { omitted }),
          code,
          kind,
          phase,
          path,
          ...locate(address?.(path) ?? path, base, project),
          ...(observations && { details: observations }),
          ...(message !== undefined && { message }),
          ...(validator && { validator }),
          ...(reference && { reference }),
          ...(partial && { referenceIncomplete: true }),
          ...(file !== undefined && { file }),
          ...(parent !== undefined && { parent }),
          ...(branch !== undefined && { branch }),
        })
      }
      const meta = schema ? details.safeParse(problem.context.issues) : undefined
      if (meta?.success && meta.data.length)
        for (const entry of meta.data) add(entry.path, entry.message, entry.code)
      else if (references)
        for (const site of references.sites) add(site.path, referenceMessage(site), undefined, site)
      else add(path, message)
      // A plugin's options or a chunk's inline game supply a local root.
      // Handlers and sibling parallel branches share that same root.
      if (cause) {
        const local =
          code === 'feature.expand' ||
          code === 'feature.assemble' ||
          (code === 'stream.unhandled' &&
            path[0] === 'chunks' &&
            path[2] === 'source' &&
            path.length === 3)
        visit(cause, local ? [...base, ...path] : base, at, undefined, operationOrigin(problem))
      }
      function branches(group: EngineIssue) {
        const report = parallelReport(group)
        if (!report) return
        for (const [i, child] of report.branches.entries()) {
          if (child.status !== 'failed') continue
          // A group with one failed branch promotes the child's code and path.
          // Its nested report still contains independent diagnostic locations.
          if (child.error.code === code && samePath(child.error.path, path)) branches(child.error)
          else visit(child.error, base, at, i)
        }
      }
      branches(problem)
    }
    visit(readIssue(value), [])
    return freeze(out)
  }

  // Both lookups are unary even when passed directly to Array.map.
  const diagnose = (error: EngineIssue) => collect(error)
  const diagnoseWith = (project: (path: SourcePath) => SourcePath) => (error: EngineIssue) =>
    collect(error, project)
  return Object.freeze({ read: () => document, trace, span, diagnose, diagnoseWith })
}
