import { sameData } from '../../../engine/src/declarations'
import { reject } from '../model/edit'
import type { PanelRegistry } from '../model/registry'
import {
  declarePanel,
  usesGenericControls,
  type PanelDefinition,
  type DefinitionRef,
} from './definition'
import { resolveRows, rowsOf, writable, groups, type Binding } from './controls'

export const needsEntity = (source: Binding['source']) =>
  ['initial', 'computed', 'runtime', 'identity', 'event'].includes(source)

/** Infer the contract from the final rows, keeping the ordered changes for later derivations. */
export function buildPanel(
  source: PanelDefinition,
  registry: PanelRegistry,
  inputs: readonly string[],
  base?: PanelDefinition,
) {
  const { id, title, version, size, parts } = source
  const { rows } = resolveRows(source)
  if (!rows.length) reject('control.count', ['parts'], '패널에 컨트롤을 추가하세요.')
  if (inputs.some((n, i) => inputs.indexOf(n) !== i || n === 'scope'))
    reject(
      'control.input',
      ['inputs'],
      '겹치지 않는 입력 이름을 사용하세요. scope는 선택 범위로 사용됩니다.',
    )
  const ports: PanelDefinition['inputs'] = inputs.map((id) => ({
    id,
    type: 'entity',
    clock: 'selection',
    required: true,
  }))
  const props: PanelDefinition['properties'] = inputs.map((id) => ({ id, type: 'text' }))
  const dependencies: DefinitionRef[] = []
  const capabilities = new Set<PanelDefinition['capabilities'][number]>(['read'])
  const commands = new Set(['close', 'dock', 'duplicate'])
  const targets = new Set<PanelDefinition['targets'][number]>()
  const prop = (p: PanelDefinition['properties'][number]) => {
    const match = props.find((q) => p.id === q.id)
    if (!match) props.push(p)
    else if (!sameData(match, p))
      reject('control.conflict', ['properties', p.id], '하위 패널과 속성의 타입 또는 범위가 다릅니다.')
  }
  const readouts = new Set<string>()
  for (const { item, source: path } of rows) {
    if (!item.binding && !groups.has(item.kind) && item.kind !== 'panel')
      reject('control.unbound', path, '컨트롤에 연결할 대상을 지정하세요.')
    if (item.panel) {
      const ref = item.panel
      if (ref.id === id && ref.version === version)
        reject('panel.cycle', [item.id], '자기 자신을 포함할 수 없습니다. 순환 연결입니다.')
      const child = registry.get(ref.id, ref.version)
      if (!usesGenericControls(child))
        reject('panel.adapter', [item.id], '컨트롤로 구성된 패널만 포함할 수 있습니다.')
      if (!dependencies.some((d) => sameData(d, ref))) dependencies.push(ref)
      for (const p of child.inputs) {
        const prior = ports.find((q) => q.id === p.id)
        if (!prior) ports.push(p)
        else if (!sameData(prior, p))
          reject('control.conflict', ['inputs', p.id], '하위 패널의 입력이 일치하지 않습니다.')
      }
      child.properties.forEach(prop)
      child.commands.forEach((v) => commands.add(v))
      child.capabilities.forEach((v) => capabilities.add(v))
      child.targets.forEach((v) => targets.add(v))
    }
    const b = item.binding
    if (!b) continue
    if (needsEntity(b.source) && !b.input)
      reject('control.input', [item.id, 'binding'], '엔티티 입력을 만들고 연결하세요.')
    if (['event', 'restart', 'runtime'].includes(b.source)) capabilities.add('run')
    if (b.source === 'feature') targets.add('feature')
    if (writable.has(item.kind)) capabilities.add('edit')
    if (b.source === 'property' && b.field) {
      if ([...inputs, 'scope'].includes(b.field))
        reject('control.property', [item.id], '공개 입력과 다른 속성 이름을 사용하세요.')
      if (!writable.has(item.kind)) readouts.add(b.field)
      else {
        const type =
          item.kind === 'toggle'
            ? 'boolean'
            : item.kind === 'text' || item.kind === 'select'
              ? 'text'
              : 'number'
        prop({
          id: b.field,
          type,
          ...(type === 'number' && item.min !== undefined && { min: item.min }),
          ...(type === 'number' && item.max !== undefined && { max: item.max }),
          ...(item.kind === 'select' && { options: item.options }),
        })
      }
    }
    commands.add(b.source)
  }
  // A readout can precede its writer or receive the type from an embedded panel.
  for (const id of readouts)
    if (!props.some((p) => p.id === id))
      prop(base?.properties.find((p) => p.id === id) ?? { id, type: 'number' })
  if (targets.has('feature') && !ports.some((p) => p.type === 'feature')) {
    if (ports.some((p) => p.id === 'feature'))
      reject('control.conflict', ['inputs', 'feature'], '구조물 입력 feature와 다른 이름을 사용하세요.')
    ports.push({ id: 'feature', type: 'feature', clock: 'selection' })
  }
  if (ports.some((p) => p.type === 'entity')) {
    prop({ id: 'scope', type: 'text', options: ['canvas', 'workspace', 'tool'] })
    targets.add('entity')
    targets.add('selection')
  }
  if (!targets.size) targets.add('world')
  const panel = declarePanel({
    id,
    title,
    version,
    size,
    renderer: 'controls',
    parts,
    inputs: ports,
    properties: props,
    dependencies,
    targets: [...targets],
    commands: [...commands],
    capabilities: [...capabilities],
    ...(base && { derivedFrom: { id: base.id, version: base.version } }),
  })
  rowsOf(panel)
  return panel
}
