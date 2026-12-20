import { checkTree, freeze } from '../declarations.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { expandParts, type EditStep } from '../composition/overrides.js'
import {
  inspectorSchema,
  type Inspector,
  type InspectorPart,
  type Readout,
  type ValueAt,
} from './schema.js'
export * from './schema.js'
export { fieldInspector, surfaceInspector, unitLabel } from './spatial.js'

export type InspectionStep = EditStep
export type InspectionRow = Readonly<{
  id: string
  label: string
  source: SourcePath
  reads: readonly SourcePath[]
}>
export type Reading = Readonly<{ id: string; label: string; value: string }>
export type InspectorPlan = Readonly<{
  ir: Inspector
  rows: readonly InspectionRow[]
  steps: readonly InspectionStep[]
  read(input: unknown): Result<readonly Reading[]>
}>
type Entry = { item: Readout; source: SourcePath }

function render(input: unknown, { path, labels }: ValueAt, source: SourcePath) {
  let cursor = input
  for (let i = 0; i < path.length; i++) {
    const key = path[i]
    if (
      !cursor ||
      typeof cursor !== 'object' ||
      Array.isArray(cursor) !== (typeof key === 'number') ||
      !Object.hasOwn(cursor, key)
    )
      throw new EngineFault(
        issue('inspector.missing', { path: [...source, 'path', i], context: { input: path } }),
      )
    cursor = Reflect.get(cursor, key)
  }
  if (cursor !== null && typeof cursor === 'object')
    throw new EngineFault(issue('inspector.scalar', { path: source, context: { input: path } }))
  const raw = String(cursor)
  return labels && Object.hasOwn(labels, raw) ? labels[raw] : raw
}
function project(entries: Entry[], input: unknown) {
  checkTree(input)
  // A short selector can repeat the same long input many times. Charge before
  // concatenation, so a failed read never materializes a partial document.
  const limit = 262144
  let room = limit
  return freeze(
    entries.map(({ item: row, source }) => {
      const { id, label, content } = row
      let value = ''
      for (let i = 0; i < content.length; i++) {
        const part = content[i]
        const text = typeof part === 'string' ? part : render(input, part, [...source, 'content', i])
        room -= text.length
        if (room < 0)
          throw new EngineFault(
            issue('inspector.size', { path: [...source, 'content', i], context: { limit } }),
          )
        value += text
      }
      return { id, label, value }
    }),
  )
}

export function compileInspector(source: unknown): InspectorPlan {
  checkTree(source)
  const ir = freeze(inspectorSchema.parse(source))
  const { active, steps } = expandParts<InspectorPart, Readout>('inspector', ir.parts, (part) => {
    switch (part.kind) {
      case 'inspector':
        return { kind: 'group', parts: part.parts }
      case 'readout':
        return { kind: 'add', item: part }
      case 'replaceReadout':
        return { kind: 'replace', field: 'row', item: part.row }
      case 'removeReadout':
        return { kind: 'remove', id: part.id }
    }
  })
  const entries = [...active.values()]
  const rows = entries.map(({ item: row, source }) => ({
    id: row.id,
    label: row.label,
    source,
    reads: row.content.flatMap((x) => (typeof x === 'string' ? [] : [x.path])),
  }))
  const read = (input: unknown) => attempt(() => project(entries, input), 'runtime', 'inspector.read')
  return freeze({ ir, rows, steps, read })
}
export function compileInspectorResult(source: unknown): Result<InspectorPlan> {
  return attempt(() => compileInspector(source), 'compile', 'inspector.invalid')
}
