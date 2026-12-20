import { z } from 'zod'
import { issue, type SourcePath, type StructuralChange } from './core.js'
import type { Session } from './checkpoints.js'
import type { Diagnose } from './input.js'
import { mapSources } from './locations.js'

const placement = z.tuple([z.literal('changes'), z.int().nonnegative(), z.literal('entity')])

// A type already in the checkpoint keeps its declaration when reused by an
// edit. For new types locate a unique supplier, never a guessed entity index.
function suppliers(batch: readonly StructuralChange[]) {
  const paths = new Map<string, SourcePath | undefined>()
  function collect(id: string, path: SourcePath) {
    paths.set(id, paths.has(id) ? undefined : path)
  }
  for (const [index, change] of batch.entries()) {
    if (change.kind === 'attach' && change.component.kind === 'data' && change.component.schema)
      collect(change.component.id, [index, 'component', 'schema'])
    if (change.kind === 'spawn') {
      for (const [slot, column] of change.entity.components.entries())
        if (column.kind === 'data' && column.schema)
          collect(column.id, [index, 'entity', 'components', slot, 'schema'])
    }
  }
  return paths
}

export function changeOrigins(
  input: Diagnose,
  saved: Diagnose,
  doc: Session,
  batch: readonly StructuralChange[],
): Diagnose {
  let added: ReturnType<typeof suppliers> | undefined
  const project = mapSources(input, (path) => {
    const [group, name, ...tail] = path
    if (group === 'changes') return { diagnose: input, path: path.slice(1) }
    if (group !== 'types' || typeof name !== 'string') return
    if (Object.hasOwn(doc.checkpoint.game.types ?? {}, name))
      return { diagnose: saved, path: ['checkpoint', 'game', ...path] }
    added ??= suppliers(batch)
    const column = added.get(name)
    if (column) return { diagnose: input, path: [...column, ...tail] }
  })
  return (error) => {
    const rows = project(error)
    const request = placement.safeParse(error.context.request)
    if (!request.success || batch[request.data[1]]?.kind !== 'spawn') return rows
    // A missing required input refers to both the type and the placement
    // that needs it. Keep the compiler's original path and cause ordering.
    const { kind, phase, code } = error
    const related = project(issue(code, { kind, phase, path: request.data }))
    if (rows.length === 1 && rows[0].match === 'ancestor' && rows[0].source.length === 0) return related
    return [...rows, ...related]
  }
}
