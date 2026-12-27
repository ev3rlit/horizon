import type { z } from 'zod'
import {
  compileInspector,
  inspector,
  readout,
  valueAt,
  removeReadout,
  replaceReadout,
} from '../../../engine/src/inspection'
import { freeze } from '../../../engine/src/declarations'
import { compileGame } from '../../../engine/src/composition/simulation'
import { columnOf, isNumeric, type FieldDescription } from '../../../engine/src/composition/model'
import type { DataValue } from '../../../engine/src/composition/schema'
import { EngineFault, type SourcePath } from '../../../engine/src/result'
import { fields, reject, type DocumentState, type Property } from '../model/edit'
import { parameters, getParameter, type Parameter } from '../model/parameters'
import {
  bindingSchema,
  controlSchema,
  declarePanel,
  isDeclaredPanel,
  type ControlStep,
  type PanelDefinition,
} from './definition'

export type Control = z.infer<typeof controlSchema>
export type Binding = z.infer<typeof bindingSchema>
export function bindingName(binding?: Binding) {
  return binding?.component
    ? columnOf({ component: binding.component, path: binding.path })
    : binding?.field
}
export const writable = new Set<Control['kind']>(['number', 'text', 'toggle', 'select', 'slider'])
export const groups = new Set<Control['kind']>(['row', 'column', 'tabs'])
export const sources = {
  initial: '초기값',
  computed: '계산값',
  runtime: '실행값',
  identity: '엔티티 이름',
  event: '이벤트 전달',
  restart: '재시작',
  parameter: '월드 속성',
  feature: '구조물 속성',
  property: '패널 속성',
}
export function validateControl(row: Control, path: SourcePath = [row.id]) {
  const { binding: b, kind, min, max } = row
  if (min !== undefined && max !== undefined && min >= max)
    reject('control.range', path, '최댓값은 최솟값보다 커야 합니다.')
  if (kind === 'progress' && (max ?? 100) <= (min ?? 0))
    reject('control.range', path, '진행 막대의 범위를 확인하세요.')
  if (kind === 'select' && (!row.options?.length || new Set(row.options).size !== row.options.length))
    reject('control.options', path, '겹치지 않는 선택지를 한 개 이상 지정하세요.')
  if (kind === 'panel' ? !row.panel : row.panel)
    reject('control.panel', path, '포함할 패널을 지정하세요.')
  if (!b) return
  const at = [...path, 'binding']
  if (b.payload !== undefined && b.source !== 'event')
    reject('control.payload', at, '이벤트에만 인자를 지정할 수 있습니다.')
  if (groups.has(kind) || kind === 'panel')
    reject('control.group', at, '그룹은 값을 직접 연결하지 않습니다.')
  if ((kind === 'button') !== (b.source === 'event' || b.source === 'restart'))
    reject('control.command', at, '명령은 버튼에 연결하세요.')
  if (writable.has(kind) && ['computed', 'runtime', 'identity'].includes(b.source))
    reject('control.readonly', at, '읽기 전용 값은 입력에 연결할 수 없습니다.')
  const model = ['initial', 'runtime', 'computed'].includes(b.source)
  if (model ? !b.component || b.field : b.path || b.component)
    reject('control.field', at, '컴포넌트와 필드 경로를 확인하세요.')
  if (!model && !['identity', 'restart'].includes(b.source) && !b.field)
    reject('control.field', at, '연결할 속성을 선택하세요.')
  if (b.source === 'parameter' && !Object.hasOwn(parameters, b.field!))
    reject('control.field', at, '등록된 월드 속성을 선택하세요.')
  if (b.source === 'feature' && !Object.hasOwn(fields, b.field!))
    reject('control.field', at, '등록된 구조물 속성을 선택하세요.')
  const type =
    b.source === 'parameter'
      ? parameters[b.field as Parameter].type === 'number'
        ? 'number'
        : 'text'
      : b.source === 'identity'
        ? 'text'
        : b.source === 'property'
          ? 'property'
          : 'number'
  const unit =
    b.source === 'parameter'
      ? parameters[b.field as Parameter].unit
      : b.source === 'feature'
        ? fields[b.field as Property][1]
        : undefined
  if (row.unit && unit && row.unit !== unit) reject('control.unit', at, '단위가 다릅니다. ' + unit)
  if (
    kind !== 'value' &&
    kind !== 'button' &&
    !model &&
    type !== 'property' &&
    (kind === 'toggle' || ['text', 'select'].includes(kind) !== (type === 'text'))
  )
    reject('control.type', at, '컨트롤과 연결 대상의 타입이 다릅니다.')
}
// An instance supplies fresh values on every read. Only the immutable,
// validated structure of an inspection is shared by instances.
const layouts = new WeakMap<PanelDefinition, ReturnType<typeof compileRows>>()
export function rowsOf(def: PanelDefinition) {
  if (!isDeclaredPanel(def)) return compileRows(def)
  const known = layouts.get(def)
  if (known) return known
  const plan = freeze(compileRows(def))
  layouts.set(def, plan)
  return plan
}
// The panel compiler needs the active rows before it can infer the final
// input ports, dependencies and editable properties of a derived panel.
export function resolveRows(def: Pick<PanelDefinition, 'id' | 'parts'>) {
  // Use the public inspection compiler for ordered overrides and provenance.
  // No mutable property or callback enters the readout plan.
  const parts = def.parts.map((step) => {
    if (step.kind === 'remove') return removeReadout(step.id)
    const row = readout(step.row.id, step.row.label, valueAt('values', step.row.id))
    return step.kind === 'replace' ? replaceReadout(row) : row
  })
  const plan = compileInspector(inspector(def.id, parts))
  const steps = plan.steps
  const rows = plan.rows.map(({ source }) => {
    const part = def.parts[Number(source[1])]
    if (part.kind === 'remove') reject('control.source', source, '표시할 행이 사라졌습니다.')
    return { item: part.row, source }
  })
  return { rows, steps }
}
function compileRows(def: PanelDefinition) {
  const { rows, steps } = resolveRows(def)
  const active = new Map(rows.map((row) => [row.item.id, row]))
  if (rows.length > 128) reject('control.count', ['parts'], '패널 하나에 128개까지 배치할 수 있습니다.')
  for (const { item, source } of rows) {
    validateControl(item, source)
    const path = new Set<string>([item.id])
    let cursor = item.parent
    while (cursor) {
      if (path.has(cursor)) reject('control.cycle', source, '그룹이 순환합니다.')
      path.add(cursor)
      const parent = active.get(cursor)?.item
      if (!parent || !groups.has(parent.kind))
        reject('control.parent', source, '상위 그룹을 찾을 수 없습니다.')
      cursor = parent.parent
    }
    const b = item.binding
    if (b?.source === 'property') {
      const prop = def.properties.find((p) => p.id === b.field)
      if (!prop) reject('control.property', source, '패널 속성 정의가 없습니다.')
      if (
        item.kind !== 'value' &&
        (item.kind === 'toggle'
          ? 'boolean'
          : ['text', 'select'].includes(item.kind)
            ? 'text'
            : 'number') !== prop.type
      )
        reject('control.type', source, '패널 속성 타입을 확인하세요.')
    }
    if (b && ['initial', 'computed', 'identity', 'runtime', 'event'].includes(b.source) && !b.input)
      reject('control.input', source, '엔티티 입력을 지정하세요.')
    if (b?.input && !def.inputs.some((p) => p.id === b.input && p.type === 'entity'))
      reject('control.input', source, '연결할 엔티티 입력이 없습니다.')
    const panel = item.panel
    if (panel && !def.dependencies.some((d) => d.id === panel.id && d.version === panel.version))
      reject('control.dependency', source, '포함할 패널의 버전을 의존성으로 선언하세요.')
  }
  if (def.presentation === 'inspector') {
    if (
      def.base !== 'inspector' ||
      def.renderer !== 'controls' ||
      def.inputs.length !== 1 ||
      def.inputs[0].type !== 'feature' ||
      def.inputs[0].clock !== 'selection' ||
      !def.targets.includes('feature') ||
      !def.capabilities.includes('read') ||
      !def.capabilities.includes('edit') ||
      !def.commands.includes('translate') ||
      !def.commands.includes('field') ||
      def.properties.length ||
      def.dependencies.length ||
      def.outputs.length
    )
      reject('panel.adapter', ['presentation'], '인스펙터의 대상과 편집 계약을 확인하세요.')
    if (!rows.length) reject('control.count', ['parts'], '필드를 추가하세요.')
    for (const { item, source } of rows) {
      const binding = item.binding
      if (
        item.parent ||
        !binding ||
        (item.kind !== 'number' && item.kind !== 'value') ||
        (binding.source !== 'feature' && !(item.kind === 'value' && binding.source === 'parameter')) ||
        binding.component ||
        binding.input ||
        binding.path ||
        item.min !== undefined ||
        item.max !== undefined ||
        item.step !== undefined
      )
        reject('control.binding', source, '구조물 숫자 또는 읽기 전용 값을 연결하세요.')
    }
  }
  return { rows, steps }
}
export function derivePanel(base: PanelDefinition, id: string, changes: ControlStep[]) {
  const panel = declarePanel({ ...base, id, parts: [...base.parts, ...changes] })
  rowsOf(panel)
  return panel
}

export const propertyPanel = declarePanel({
  id: 'atmosphere',
  title: '환경 속성',
  version: 1,
  renderer: 'controls',
  size: [380, 520],
  capabilities: ['read', 'edit'],
  commands: ['dock', 'duplicate', 'close', 'parameter'],
  parts: [
    { kind: 'add', row: { id: 'weather', kind: 'column', label: '대기' } },
    {
      kind: 'add',
      row: {
        id: 'clouds',
        kind: 'slider',
        label: '구름량',
        parent: 'weather',
        step: 0.01,
        binding: { source: 'parameter', field: 'environment.clouds' },
      },
    },
    {
      kind: 'add',
      row: {
        id: 'haze',
        kind: 'number',
        label: '안개',
        parent: 'weather',
        step: 0.01,
        binding: { source: 'parameter', field: 'environment.haze' },
      },
    },
    {
      kind: 'add',
      row: {
        id: 'elevation',
        kind: 'number',
        label: '태양 고도',
        unit: '°',
        binding: { source: 'parameter', field: 'environment.elevation' },
      },
    },
    {
      kind: 'add',
      row: {
        id: 'zenith',
        kind: 'text',
        label: '하늘 색상',
        binding: { source: 'parameter', field: 'environment.zenith' },
      },
    },
  ],
})
export type FieldInfo = {
  field?: FieldDescription
  read: boolean
  write: boolean
  type: 'text' | 'number' | 'boolean'
  unit?: string
  min?: number
  max?: number
  path: SourcePath
  value: string | number | boolean
  clock: 'document' | 'simulation'
}
type RuntimeRead = (entity: string, component: string, path?: string[]) => DataValue | undefined
const plans = new WeakMap<DocumentState, ReturnType<typeof compileGame>>()
export function linkedGame(game: DocumentState) {
  let plan = plans.get(game)
  if (!plan && game.world.simulation) {
    plan = compileGame(game.world.simulation.game)
    plans.set(game, plan)
  }
  return plan
}
const derived = new WeakMap<DocumentState, ReturnType<ReturnType<typeof compileGame>['prepare']>>()
function compute(game: DocumentState, field: FieldDescription) {
  let run = derived.get(game)
  if (!run) {
    run = linkedGame(game)!.prepare()
    derived.set(game, run)
  }
  return run.read(field.ref)
}
export const displayValue = (value: DataValue | undefined) =>
  value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : value
export function fieldInfo(
  game: DocumentState,
  b: Binding,
  target?: string,
  runtime?: RuntimeRead,
): FieldInfo {
  const { world } = game
  const field = b.field ?? ''
  const base = { type: 'number' as const, read: true, write: true, clock: 'document' as const }
  if (b.source === 'parameter') {
    const name = field as Parameter
    if (!Object.hasOwn(parameters, name)) reject('field.missing', [name], '없는 월드 속성입니다.')
    const meta = parameters[name]
    return {
      ...base,
      type: meta.type === 'color' ? 'text' : 'number',
      unit: meta.unit,
      path: field.split('.'),
      value: getParameter(world, name),
      ...(meta.type === 'number' && { min: meta.range.min, max: meta.range.max }),
    }
  }
  if (b.source === 'feature') {
    const index = world.architecture.features.findIndex((f) => f.id === target)
    const name = field as Property
    const item = world.architecture.features[index]
    if (!item || !target || !Object.hasOwn(fields, name) || !Object.hasOwn(item, name))
      reject(
        'feature.missing',
        ['architecture', 'features', target ?? '', field],
        '대상 구조물 또는 속성이 없습니다.',
      )
    const [, unit, range] = fields[name]
    return {
      ...base,
      path: ['architecture', 'features', index, field],
      unit,
      min: range.min,
      max: range.max,
      value: Reflect.get(item, name),
    }
  }
  const entities = world.simulation?.game.entities ?? []
  const i = entities.findIndex((e) => e.id === target)
  const path = ['simulation', 'game', 'entities', i < 0 ? (target ?? '') : i]
  const entity = entities[i]
  if (!entity) reject('entity.missing', path, '대상 엔티티를 연결하세요. ' + (target ?? ''))
  if (b.source === 'identity')
    return { ...base, type: 'text', write: false, path: [...path, 'id'], value: entity.id }
  const name = bindingName(b)
  const leaf = linkedGame(game)!
    .fields(entity.id)
    .find((f) => columnOf(f.ref) === name)
  if (!leaf || !b.component)
    reject(
      'component.missing',
      [...path, 'components', b.component ?? '', ...(b.path ?? [])],
      '찾을 수 없는 필드입니다. ' + name,
    )
  const type = leaf.schema
  const number = isNumeric(type)
  const calculated = number && type.computed !== undefined
  const origin = leaf.inputs.at(-1) ?? leaf.definition
  const source = ['simulation', 'game', ...origin]
  const descriptor: Omit<FieldInfo, 'value' | 'path'> = {
    ...base,
    field: leaf,
    type: number ? 'number' : type.type === 'boolean' ? 'boolean' : 'text',
    ...(number && { unit: type.unit, min: type.min, max: type.max }),
  }
  if (b.source === 'runtime') {
    if (!runtime) reject('runtime.stopped', source, '플레이를 시작하세요.')
    return {
      ...descriptor,
      path: source,
      write: false,
      clock: 'simulation',
      value: displayValue(runtime(entity.id, b.component, b.path)),
    }
  }
  if (b.source === 'computed' && calculated)
    return { ...descriptor, path: source, write: false, value: compute(game, leaf) }
  if (b.source !== 'initial' || calculated)
    reject('control.readonly', source, '초기값과 읽기 전용 계산값의 연결을 확인하세요.')
  return {
    ...descriptor,
    path: source,
    value: number && leaf.initial === undefined ? compute(game, leaf) : displayValue(leaf.initial),
  }
}

const readers = new WeakMap<Control, ReturnType<typeof compileInspector>>()
// Inspection reads only the resolved scalar. Mutations use the editor command path separately.
export function readField(row: Control, info: FieldInfo) {
  if (row.unit && (info.field || info.unit) && row.unit !== info.unit)
    reject('control.unit', info.path, '단위가 다릅니다. ' + (info.unit ?? '단위 없음'))
  if (
    info.field &&
    row.kind !== 'value' &&
    info.type !==
      (row.kind === 'toggle'
        ? 'boolean'
        : row.kind === 'select' || row.kind === 'text'
          ? 'text'
          : 'number')
  )
    reject('control.type', info.path, '컨트롤과 필드의 타입이 다릅니다.')
  let plan = readers.get(row)
  if (!plan) {
    plan = compileInspector(inspector('Panel', readout(row.id, row.label, valueAt('value'))))
    if (Object.isFrozen(row)) readers.set(row, plan)
  }
  const result = plan.read({ value: info.value })
  if (!result.ok) throw new EngineFault(result.error)
  return result.value[0].value
}
