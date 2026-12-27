import { inspectionForm, tools, type InspectorField } from '@everlight/foundation/tools'
import { ui, type ViewNode } from 'everlight-engine/ui'
import { EngineFault, type Result } from 'everlight-engine/result'
import type { Feature, World } from '../../../engine/src/world'
import { fields, type Property } from '../model/edit'
import { parameters, getParameter, type Parameter } from '../model/parameters'
import type { PanelDefinition } from './definition'
import { rowsOf } from './controls'

const categories = { spire: '첨탑', halo: '고리', viaduct: '고가교' }
function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

function compile(def: PanelDefinition, feature: Feature) {
  const columns: InspectorField[] = []
  const sources = new Map<
    string,
    { property?: Property; read: (f: Feature, w: World) => number | string }
  >()
  for (const { item: row } of rowsOf(def).rows) {
    const { id, label, binding } = row
    if (binding?.source === 'feature') {
      const key = binding.field as Property
      if (!Object.hasOwn(feature, key)) continue
      const [, unit, range] = fields[key]
      const writable = row.kind === 'number'
      columns.push({ id, label, unit, ...(writable && { editor: range }) })
      sources.set(id, {
        property: writable ? key : undefined,
        read: (f) => {
          const value = Object.getOwnPropertyDescriptor(f, key)!.value as number
          return writable ? value : String(value)
        },
      })
    } else if (binding?.source === 'parameter') {
      const key = binding.field as Parameter
      const { unit } = parameters[key]
      columns.push({ id, label, unit: unit === 'normalized' || unit === 'factor' ? '' : unit })
      sources.set(id, { read: (_, w) => String(getParameter(w, key)) })
    }
  }
  const form = inspectionForm(def.id, columns)
  const plan = unwrap(ui.compile({ ...form, version: def.version }, tools))
  return { plan, sources }
}

// Only the immutable shape is shared. Each canvas instance binds its own inputs and actions.
const plans = new WeakMap<PanelDefinition, Map<Feature['kind'], ReturnType<typeof compile>>>()
export function inspectStructure(def: PanelDefinition, feature: Feature, world: World) {
  let byKind = plans.get(def)
  if (!byKind) plans.set(def, (byKind = new Map()))
  const model = byKind.get(feature.kind) ?? compile(def, feature)
  byKind.set(feature.kind, model)
  const values = Object.fromEntries(
    Array.from(model.sources, ([key, field]) => [key, field.read(feature, world)]),
  )
  const inputs = { values, title: feature.id!, category: categories[feature.kind] }
  const session = unwrap(unwrap(model.plan.prepare({ inputs }, { mode: 'sample' })).commit())
  const [head, body] = session.read()!.children
  const [title, category, move, focus] = head.children.map((item) => item.children[0])
  const rows = body.children.map((node) => ({
    node,
    property: model.sources.get(node.source.part)?.property,
    label: String(node.props.name),
    unit: String(node.props.description ?? ''),
  }))
  return {
    title: String(title.props.text),
    category: String(category.props.text),
    move,
    focus,
    rows,
    activate(node: ViewNode) {
      return unwrap(session.dispatch(node.key, 'activate')).events[0].port
    },
    change(node: ViewNode, value: number) {
      const event = unwrap(session.dispatch(node.key, 'commit', { value })).events[0]
      if (
        event?.port === 'change' &&
        event.args.value === value &&
        event.args.field === node.source.part
      )
        return model.sources.get(node.source.part)?.property
    },
    dispose: session.dispose,
  }
}
export type Inspection = ReturnType<typeof inspectStructure>
