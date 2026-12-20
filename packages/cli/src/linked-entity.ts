import { componentsOf, type Entity, type GamePlan, type Simulation } from './core.js'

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

// The plan already resolved these addresses, including inherited fields.
export function storedValues(run: Simulation, spec: Entity) {
  return Object.fromEntries(
    run.fields(spec.id).flatMap(({ ref, schema }) => {
      if (schema.type === 'integer' || schema.type === 'number') return []
      const value = run.value(ref)
      return value === undefined ? [] : [[[ref.component, ...(ref.path ?? [])].join('.'), value]]
    }),
  )
}
