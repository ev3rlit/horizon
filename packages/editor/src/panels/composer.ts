import { sameData } from '../../../engine/src/declarations'
import { asIssue, type EngineIssue } from '../../../engine/src/result'
import { reject } from '../model/edit'
import type { PanelRegistry } from '../model/registry'
import { declarePanel, type PanelDefinition, type ControlStep, type DefinitionRef } from './definition'
import { inspectorPanel } from './inspector'
import { rowsOf, writable, groups, type Control } from './controls'

export const palette = {
  number: '숫자 입력',
  text: '문자 입력',
  slider: '슬라이더',
  toggle: '토글',
  select: '선택 목록',
  value: '값 표시',
  progress: '진행 막대',
  button: '버튼',
  row: '행',
  column: '열',
  tabs: '탭 그룹',
  panel: '패널 포함',
} satisfies Record<Control['kind'], string>
type Kind = Control['kind']
type Group = 'row' | 'column' | 'tabs'
export type Design = {
  id: string
  title: string
  version: number
  size: [number, number]
  inputs: string[]
  rows: Control[]
  base?: PanelDefinition
}
export function newDesign(id: string, base?: PanelDefinition): Design {
  if (base && base.renderer !== 'controls')
    reject('composer.adapter', ['renderer'], '공통 컨트롤로 구성된 패널을 선택하세요.')
  return {
    id,
    title: base ? base.title + ' 사본' : '새 패널',
    size: base ? [...base.size] : [368, 496],
    version: 1,
    inputs: base?.inputs.filter((p) => p.type === 'entity').map((p) => p.id) ?? [],
    rows: base ? rowsOf(base).rows.map((r) => structuredClone(r.item)) : [],
    ...(base && { base }),
  }
}
export type Edit =
  | { kind: 'settings'; values: Partial<Pick<Design, 'id' | 'title' | 'size' | 'version'>> }
  | { kind: 'input'; at: number; name?: string }
  | { kind: 'add'; type: Kind; parent?: string; panel?: DefinitionRef }
  | { kind: 'patch'; id: string; values: Partial<Omit<Control, 'id'>> }
  | { kind: 'move'; id: string; by: -1 | 1 }
  | { kind: 'remove' | 'duplicate' | 'ungroup'; id: string }
  | { kind: 'wrap'; id: string; type: Group }
export function descendants(rows: Control[], id: string) {
  const found = new Set([id])
  let before = 0
  while (before !== found.size) {
    before = found.size
    for (const row of rows) if (row.parent && found.has(row.parent)) found.add(row.id)
  }
  return found
}
function parentOf(row: Control, parent?: string) {
  if (parent) row.parent = parent
  else delete row.parent
}
export function editDesign(source: Design, edit: Edit, active?: string) {
  const design: Design = { ...source, rows: structuredClone(source.rows), inputs: [...source.inputs] }
  const rows = design.rows
  const taken = new Set(rows.map((r) => r.id))
  const next = (kind: string) => {
    let i = 1
    while (taken.has(kind + '-' + i)) i++
    const id = kind + '-' + i
    taken.add(id)
    return id
  }
  let selected = active
  if (edit.kind === 'settings') Object.assign(design, edit.values)
  else if (edit.kind === 'input') {
    const old = design.inputs[edit.at]
    if (edit.name !== undefined) design.inputs.splice(edit.at, 1, edit.name)
    else design.inputs.splice(edit.at, 1)
    if (old !== undefined && edit.name !== undefined)
      for (const row of rows) if (row.binding?.input === old) row.binding.input = edit.name
  } else if (edit.kind === 'add') {
    selected = next(edit.type)
    const field: Control = { id: selected, kind: edit.type, label: palette[edit.type] }
    if (design.base?.presentation === 'inspector') {
      field.binding = { source: 'feature', field: edit.type === 'number' ? 'height' : 'width' }
    }
    if (edit.type === 'progress') Object.assign(field, { min: 0, max: 100 })
    if (edit.type === 'select') field.options = ['A', 'B']
    if (edit.panel) field.panel = edit.panel
    parentOf(field, edit.parent)
    rows.push(field)
  } else {
    const at = rows.findIndex((r) => r.id === edit.id),
      current = rows[at]
    if (!current) reject('composer.missing', [edit.id], '선택한 요소가 없습니다.')
    const family = descendants(rows, edit.id)
    selected = edit.id
    switch (edit.kind) {
      case 'patch':
        for (const [k, v] of Object.entries(edit.values)) {
          if (v === undefined) Reflect.deleteProperty(current, k)
          else Reflect.set(current, k, structuredClone(v))
        }
        break
      case 'duplicate': {
        const copies = rows.filter((r) => family.has(r.id)).map((r) => structuredClone(r))
        const ids = new Map(copies.map((r) => [r.id, next(r.kind)]))
        for (const copy of copies) {
          if (copy.id === current.id) copy.label = (copy.label + ' 사본').slice(0, 64)
          copy.id = ids.get(copy.id)!
          if (copy.parent) copy.parent = ids.get(copy.parent) ?? copy.parent
        }
        rows.splice(at + 1, 0, ...copies)
        selected = ids.get(current.id)
        break
      }
      case 'move': {
        const siblings = rows.filter((r) => r.parent === current.parent)
        const other = siblings[siblings.indexOf(current) + edit.by]
        if (other) {
          const to = rows.indexOf(other)
          rows[at] = other
          rows[to] = current
        }
        break
      }
      case 'remove':
        design.rows = rows.filter((r) => !family.has(r.id))
        selected = design.rows[Math.min(at, design.rows.length - 1)]?.id
        break
      case 'wrap': {
        selected = next(edit.type)
        const group: Control = { kind: edit.type, id: selected, label: palette[edit.type] }
        parentOf(group, current.parent)
        current.parent = selected
        rows.splice(at, 0, group)
        break
      }
      case 'ungroup':
        for (const r of rows) if (r.parent === current.id) parentOf(r, current.parent)
        rows.splice(at, 1)
        selected = rows[at]?.id ?? rows.at(-1)?.id
        break
    }
  }
  return { design, selected }
}

// Replacements preserve the engine's source chain. Reordering is a new
// sequence of readouts, so retain its parent version and the resulting order.
function steps({ rows, base }: Design): ControlStep[] {
  const add = (row: Control) => ({ kind: 'add' as const, row })
  if (!base) return rows.map(add)
  const original = rowsOf(base).rows.map((r) => r.item)
  const surviving = original.filter((o) => rows.some((r) => r.id === o.id))
  if (!surviving.every((r, i) => rows[i]?.id === r.id)) return rows.map(add)
  const parts = [...base.parts]
  for (const old of original) {
    const row = rows.find((r) => r.id === old.id)
    if (!row) parts.push({ kind: 'remove', id: old.id })
    else if (!sameData(row, old)) parts.push({ kind: 'replace', row })
  }
  parts.push(...rows.slice(surviving.length).map(add))
  return parts.length <= 512 ? parts : rows.map(add)
}
export const needsEntity = (source: string) =>
  ['initial', 'computed', 'runtime', 'identity', 'event'].includes(source)
export function buildPanel(design: Design, registry: PanelRegistry) {
  const { id, title, version, inputs, rows, size, base } = design
  if (base?.presentation === 'inspector')
    return inspectorPanel({ id, title, version, size }, steps(design), base)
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
  for (const item of rows) {
    if (item.panel) {
      const ref = item.panel
      if (ref.id === id && ref.version === version)
        reject('panel.cycle', [item.id], '자기 자신을 포함할 수 없습니다. 순환 연결입니다.')
      const child = registry.get(ref.id, ref.version)
      if (child.renderer !== 'controls' || child.presentation === 'inspector')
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
    parts: steps(design),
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

type Snapshot = { design: Design; selected?: string }
export class Composer {
  private back: Snapshot[] = []
  private forward: Snapshot[] = []
  error?: EngineIssue
  preview?: PanelDefinition
  selected?: string
  constructor(
    public current: Design,
    private registry: PanelRegistry,
    private check?: (panel: PanelDefinition) => void,
  ) {
    this.selected = current.rows[0]?.id
    this.validate()
  }
  checkWith(check: (panel: PanelDefinition) => void) {
    this.check = check
    this.validate()
  }
  private validate() {
    this.error = undefined
    try {
      const panel = buildPanel(this.current, this.registry)
      this.check?.(panel)
      this.preview = panel
    } catch (error) {
      this.error = asIssue(error, 'validation', 'composer.invalid')
    }
  }
  get incomplete() {
    return this.current.rows.find((r) => !r.binding && !groups.has(r.kind) && r.kind !== 'panel')
  }
  get canUndo() {
    return !!this.back.length
  }
  get canRedo() {
    return !!this.forward.length
  }
  get canSave() {
    return !!this.current.rows.length && !this.incomplete && !this.error && !!this.preview
  }
  private snapshot() {
    return { design: this.current, selected: this.selected }
  }
  private apply(state: Snapshot) {
    this.current = state.design
    this.selected = state.selected
    this.validate()
  }
  edit(change: Edit) {
    const next = editDesign(this.current, change, this.selected)
    this.back.push(this.snapshot())
    if (this.back.length > 128) this.back.shift()
    this.forward = []
    this.apply(next)
  }
  undo() {
    const prior = this.back.pop()
    if (prior) {
      this.forward.push(this.snapshot())
      this.apply(prior)
    }
  }
  redo() {
    const next = this.forward.pop()
    if (next) {
      this.back.push(this.snapshot())
      this.apply(next)
    }
  }
}
