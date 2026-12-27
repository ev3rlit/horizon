/** Public, serializable panel declarations for the existing editor canvas. */
import { reject } from '../model/edit'
import { PanelRegistry, registryFor } from '../model/registry'
import { buildPanel } from './composer'
import { groups, resolveRows, type Control } from './controls'
import { declarePanel, usesGenericControls, type ControlStep, type PanelDefinition } from './definition'

export type PanelOptions = {
  id: string
  title: string
  version?: number
  size?: readonly [number, number]
  /** Named entity selections exposed by the panel. */
  inputs?: readonly string[]
  /** Project definitions available to embedded panel references, including their dependencies. */
  dependencies?: readonly PanelDefinition[]
}

function compose(options: PanelOptions, parts: ControlStep[], base?: PanelDefinition) {
  const { id, title, version = 1, size = base?.size ?? [368, 496], dependencies = [] } = options
  if (base && base.id === id && base.version === version)
    reject('panel.duplicate', ['version'], '새 ID 또는 다른 버전을 지정하세요.')
  const inputs = options.inputs ?? base?.inputs.filter((p) => p.type === 'entity').map((p) => p.id) ?? []
  const source = declarePanel({ id, title, version, size: [...size], renderer: 'controls', parts })
  const rows = resolveRows(source).rows.map(({ item, source: path }) => {
    if (!item.binding && !groups.has(item.kind) && item.kind !== 'panel')
      reject('control.unbound', path, '컨트롤에 연결할 대상을 지정하세요.')
    return item
  })
  if (!rows.length) reject('control.count', ['parts'], '패널에 컨트롤을 추가하세요.')
  const panel = buildPanel(
    { id, title, version, size: source.size, inputs: [...inputs], rows, base },
    registryFor({ definitions: [...dependencies] }),
    source.parts,
  )
  // Check the whole graph including this root against the editor's nesting and identifier rules.
  new PanelRegistry([...dependencies, panel])
  return panel
}

/** Compose a panel and infer its contract from the controls and embedded panels. */
export function definePanel({ rows, ...options }: PanelOptions & { rows: readonly Control[] }) {
  return compose(
    options,
    rows.map((row) => ({ kind: 'add', row })),
  )
}

/** Preserve the ordered source chain while recalculating the contract from the resulting rows. */
export function derivePanel(base: PanelDefinition, options: PanelOptions, ...changes: ControlStep[]) {
  if (!usesGenericControls(base)) reject('panel.adapter', ['renderer'], '일반 컨트롤 패널을 지정하세요.')
  return compose(options, [...base.parts, ...changes], base)
}
