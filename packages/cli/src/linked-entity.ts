import { componentsOf, ref, type Entity, type GamePlan, type Simulation } from './core.js'

type Game = GamePlan['ir']
type Column = Entity['components'][number]

/** Reattach the type the linker interned so the component can be used alone. */
export function declaredColumn(ir: Game, column: Column): Column {
  if (column.kind !== 'data') return column
  return { ...column, schema: ir.types![column.id] }
}

/** Export only the selected placement's transitive template dependencies.
 * The engine owns membership, precedence and field evaluation. */
export function declaredEntity(ir: Game, placement: Entity): Entity {
  const needed = new Set(placement.bases)
  for (const name of needed) {
    for (const parent of ir.templates![name].bases ?? []) needed.add(parent)
  }
  const components = componentsOf(ir, placement).map((column) => declaredColumn(ir, column))
  return {
    ...placement,
    components,
    ...(needed.size && {
      templates: Object.fromEntries(Object.entries(ir.templates!).filter(([id]) => needed.has(id))),
    }),
  }
}

type ValueType = NonNullable<Game['types']>[string]

/** The numeric graph omits stored fields. The linked type gives us their
 * addresses only. Defaults, ordering, nullable and optional semantics belong
 * to Simulation.value. A collection is one value, never a set of fields. */
function* storedPaths(type: ValueType, path: string[] = []): Generator<string[]> {
  switch (type.type) {
    case 'tag':
    case 'number':
    case 'integer':
      return
    case 'struct':
      for (const key of Object.keys(type.fields).sort())
        yield* storedPaths(type.fields[key], [...path, key])
      return
    default:
      yield path
  }
}

export function storedColumns(run: Simulation, numeric: ReadonlyMap<string, readonly string[]>) {
  const columns: { component: string; entities: string[] }[] = []
  for (const [id, type] of Object.entries(run.ir.types ?? {})) {
    const paths = [...storedPaths(type)]
    if (!paths.length) continue
    // A plain numeric declaration elsewhere may have the same component id.
    const scalar = new Set(numeric.get(id))
    const entities = run.query(id).filter((name) => !scalar.has(name))
    if (!entities.length) continue
    for (const path of paths) columns.push({ component: [id, ...path].join('.'), entities })
  }
  return columns
}

export function storedValues(run: Simulation, spec: Entity) {
  const entries = new Map<string, Exclude<ReturnType<Simulation['value']>, undefined>>()
  for (const column of spec.components) {
    if (column.kind !== 'data' || !column.schema) continue
    for (const path of storedPaths(column.schema)) {
      const value = run.value(ref(spec.id, column.id, ...path))
      if (value !== undefined) entries.set([column.id, ...path].join('.'), value)
    }
  }
  return Object.fromEntries(entries)
}
