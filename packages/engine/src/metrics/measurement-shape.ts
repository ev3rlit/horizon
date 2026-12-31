import type { SourcePath } from '../result.js'
import type { Unit } from '../units/catalog.js'

type Kind = 'number' | 'string' | 'array' | 'struct' | 'unknown'
export type Shape = {
  kind: Kind
  unit?: Unit
  fields?: ReadonlyMap<string, Shape>
  element?: Shape
}
const unknown: Shape = { kind: 'unknown' }
const string: Shape = { kind: 'string' }
const array = (element: Shape): Shape => ({ kind: 'array', element })
const record = (fields: Map<string, Shape>): Shape => ({ kind: 'struct', fields })

type QuerySource = {
  kind: 'query'
  query: string
  columns: Readonly<Record<string, string>>
  columnUnits?: Readonly<Record<string, Unit>>
}

export function sourceShape(
  spec: QuerySource,
  _type: undefined,
  _unit: undefined,
  _path: SourcePath,
): Shape {
  const fields = new Map<string, Shape>([
    ['id', string],
    ['relations', unknown],
  ])
  for (const key of Object.keys(spec.columns)) {
    const unit = spec.columnUnits?.[key]
    fields.set(key, unit ? { kind: 'number', unit } : unknown)
  }
  return array(record(fields))
}
