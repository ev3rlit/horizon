import { checkTree } from './declarations.js'
import { issue, type EngineIssue, type SourcePath } from './result.js'

/** A source-map extension runs only in the authoring host. Inspect its
 * descriptors before copying the path or visiting the source document. */
export function checkedPath(path: SourcePath): SourcePath {
  if (!Array.isArray(path)) throw new TypeError('source.invalidProjection')
  // A path may combine an outer declaration with an expanded document.
  // Bound either side to the same depth as an authored tree.
  checkTree(path, 1 + 2 * 64, 1)
  if (!path.every((p) => typeof p === 'string' || (Number.isSafeInteger(p) && p >= 0)))
    throw new TypeError('source.invalidProjection')
  return path.slice()
}

type Projection = (path: SourcePath) => SourcePath

/** Projection is secondary information. The game error remains the primary
 * diagnostic even when a host mapper throws or returns malformed data. */
export function resolveOrigin(
  path: SourcePath,
  origin: SourcePath,
  project?: Projection,
): { origin: SourcePath; projectionError?: EngineIssue } {
  if (!project) return { origin }
  try {
    return { origin: checkedPath(project(path.slice())) }
  } catch {
    return {
      origin,
      projectionError: issue('source.invalidProjection', {
        kind: 'invariant',
        phase: 'compile',
        path: origin,
      }),
    }
  }
}
