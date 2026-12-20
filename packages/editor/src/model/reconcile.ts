import { asIssue, issue, type EngineIssue } from '../../../../src/engine/result'
import type { World } from '../../../../src/engine/world'
import type { FileEntry, Snapshot } from '../host/project-host'
import { openWorld, worldFormat } from './project'
import { compare } from './commands'

// A stable feature ID is clearer than a list index for property edits.
// Keep indices when the features themselves were added, removed or moved.
export function worldDifferences(disk: World, edited: World) {
  return compare('game', disk, edited).map((item) => {
    const [a, b, index, ...rest] = item.path
    if (a !== 'architecture' || b !== 'features' || typeof index !== 'number') return item
    const id = disk.architecture.features[index]?.id
    return id && edited.architecture.features[index]?.id === id
      ? { ...item, path: [a, b, id, ...rest] }
      : item
  })
}

export type Problem = { kind: 'missing' | 'invalid'; error: EngineIssue }
export type Conflict = { kind: 'conflict'; disk: Snapshot; world: World }
export type External = Problem | Conflict
export function locate(base: Snapshot, entries: FileEntry[]) {
  // A directory listing can be denied while access to a known file is still
  // allowed. Ask the host to check the original path before inferring a move.
  if (
    entries.some((e) =>
      e.kind === 'file' ? e.path === base.path : e.denied && base.path.startsWith(e.path + '/'),
    )
  )
    return base.path
  const matches = entries.filter((e) => e.kind === 'file' && e.identity === base.identity)
  if (matches.length === 1 && worldFormat(matches[0].path) === worldFormat(base.path))
    return matches[0].path
}
export const missing = (path: string): Problem => ({
  kind: 'missing',
  error: issue('project.removed', {
    path: [path],
    phase: 'effect',
    message: '원본을 찾을 수 없습니다. 편집 내용은 유지했습니다.',
  }),
})
export const invalid = (cause: unknown): Problem => ({
  kind: 'invalid',
  error: asIssue(cause, 'validation', 'document.invalid'),
})
export function inspectDisk(
  base: Snapshot,
  disk: Snapshot,
  protectedEdits: boolean,
): External | { kind: 'same' } | { kind: 'update'; world: World } {
  if (disk.hash === base.hash && (!protectedEdits || disk.identity === base.identity))
    return { kind: 'same' }
  try {
    const { world } = openWorld(disk)
    return protectedEdits ? { kind: 'conflict', disk, world } : { kind: 'update', world }
  } catch (error) {
    return invalid(error)
  }
}
