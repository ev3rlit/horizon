/** Editable canvas inspector declarations. The editor owns targets and write authority. */
import { fields, reject, type Property } from '../model/edit'
import { rowsOf } from './controls'
import { declarePanel, type ControlStep, type PanelDefinition } from './definition'

type Identity = Pick<PanelDefinition, 'id' | 'title' | 'version'> &
  Partial<Pick<PanelDefinition, 'size'>>

/** A feature field is visible only on structures which have that property. */
const structureFields = (
  ['height', 'radius', 'pylon', 'width', 'yaw', 'tilt', 'segments', 'spans'] satisfies Property[]
).map((field): ControlStep => ({
  kind: 'add',
  row: { id: field, label: fields[field][0], kind: 'number', binding: { source: 'feature', field } },
}))

export function inspectorPanel(identity: Identity, parts: ControlStep[], base?: PanelDefinition) {
  const panel = declarePanel({
    id: identity.id,
    version: identity.version,
    title: identity.title,
    size: identity.size ?? base?.size ?? [360, 360],
    presentation: 'inspector',
    renderer: 'controls',
    targets: ['feature', 'selection'],
    commands: [
      'dock',
      'duplicate',
      'close',
      'target',
      'field',
      'translate',
      ...(identity.id === 'inspector' ? ['remove'] : []),
    ],
    capabilities: ['read', 'edit'],
    inputs: [{ id: 'target', type: 'feature', clock: 'selection' }],
    ...(base && { derivedFrom: { id: base.id, version: base.version } }),
    parts,
  })
  rowsOf(panel)
  return panel
}

export const structureInspector = inspectorPanel(
  { id: 'inspector', version: 1, title: '인스펙터' },
  structureFields,
)

/** Copy the complete source chain so a project can install the result without its parent. */
export function deriveInspector(base: PanelDefinition, identity: Identity, ...changes: ControlStep[]) {
  if (base.presentation !== 'inspector')
    reject('panel.adapter', ['presentation'], '인스펙터를 선택하세요.')
  return inspectorPanel(identity, [...base.parts, ...changes], base)
}
