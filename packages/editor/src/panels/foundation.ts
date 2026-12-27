import { panelForm, panelTools } from '@everlight/foundation/tools'
import { ui, type ViewNode } from 'everlight-engine/ui'
import { EngineFault, type Result } from 'everlight-engine/result'
import { sameData } from '../../../engine/src/declarations'
import { reject } from '../model/edit'
import { declarePanel, isDeclaredPanel, type PanelDefinition, type ControlStep } from './definition'
import { rowsOf, type Control } from './controls'
import { entitySections } from './entity-sections'
import { liveSections } from './live-sections'
import { worldSections } from './world-sections'

const sections = { ...worldSections, ...liveSections, ...entitySections }
type Adapter = keyof typeof sections
// A host must retain the surface it attaches to and a way to finish a pending edit.
const required: Partial<{ [K in Adapter]: readonly (typeof sections)[K][number][] }> = {
  viewport: ['surface'],
  play: ['surface'],
  ui: ['mode', 'content'],
  'reactive-context': ['document', 'status'],
  'plan-review': ['selection', 'revision', 'edit', 'status'],
  declaration: ['source'],
  signals: ['source'],
  rules: ['target', 'source'],
  hierarchy: ['features'],
  shader: ['render'],
  'game-hierarchy': ['form'],
  'component-editor': ['form'],
  'entity-inspector': ['form'],
  'rule-editor': ['form'],
}

export function panelSlot(id: string): Control {
  return { kind: 'slot', id, label: id }
}

/** Reuse one public definition format for the installed host and every project variant. */
export function composeSurface(
  base: PanelDefinition,
  identity: Pick<PanelDefinition, 'id' | 'title' | 'version' | 'size'>,
  parts: ControlStep[],
) {
  return declarePanel({
    ...base,
    ...identity,
    parts,
    derivedFrom: { id: base.id, version: base.version },
  })
}

export function hostTemplate(spec: Parameters<typeof declarePanel>[0]) {
  const { renderer, version } = spec
  if (!Object.hasOwn(sections, renderer))
    reject('panel.adapter', ['renderer'], '등록된 패널이 없습니다.')
  const names = sections[renderer as Adapter]
  return declarePanel({
    ...spec,
    renderer: 'controls',
    adapter: { id: renderer, version },
    parts: names.map((name) => ({ kind: 'add', row: panelSlot(name) })),
  })
}

export function requiredSlots(panel: PanelDefinition): readonly string[] {
  return panel.adapter && Object.hasOwn(required, panel.adapter.id)
    ? [...(required[panel.adapter.id as Adapter] ?? [])]
    : []
}

// Never accept a different command, input, feature binding or resource type from a file.
function hostContract({ id, title, version, size, derivedFrom, parts, ...contract }: PanelDefinition) {
  return contract
}
export function validateSurface(def: PanelDefinition, host?: PanelDefinition) {
  const adapter = def.adapter!.id as Adapter
  if (
    !host ||
    !Object.hasOwn(sections, adapter) ||
    host.version !== def.adapter!.version ||
    !sameData(hostContract(def), hostContract(host))
  )
    reject('panel.adapter', [def.id, 'adapter'], '등록된 원본의 판본과 실행 계약이 필요합니다.')
  const allowed: readonly string[] = sections[adapter]
  const slots = new Set<string>()
  for (const { item, source } of rowsOf(def).rows) {
    if (item.kind === 'slot') {
      if (!allowed.includes(item.id) || !sameData(item, panelSlot(item.id)))
        reject('panel.slot', source, '이 패널에 없는 영역입니다. ' + item.id)
      slots.add(item.id)
      continue
    }
    const b = item.binding
    if (
      !b ||
      item.parent ||
      item.panel ||
      (item.kind !== 'value' && item.kind !== 'progress') ||
      !(
        b.source === 'parameter' ||
        (b.source === 'feature' && def.inputs.some((p) => p.type === 'feature')) ||
        (['identity', 'initial', 'computed', 'runtime'].includes(b.source) &&
          b.input &&
          def.inputs.some((p) => p.type === 'entity' && p.id === b.input))
      )
    )
      reject(
        'panel.binding',
        source,
        '같은 패널의 공개 입력 또는 월드의 읽기 전용 값만 추가할 수 있습니다.',
      )
  }
  if (!slots.size || requiredSlots(def).some((key) => !slots.has(key)))
    reject(
      'panel.required',
      [def.id, 'parts'],
      '실행과 편집에 필요한 영역을 유지하세요. ' + requiredSlots(def).join(', '),
    )
}

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

// Only the immutable layout and control routing are shared. The host owns live data.
function compilePanel(def: PanelDefinition) {
  const sourceRows = rowsOf(def).rows.map((r) => r.item)
  const fields = new Map(sourceRows.map((row) => [row.id, row]))
  const form = panelForm(def.id, def.version, sourceRows)
  const plan = unwrap(ui.compile(form, panelTools))
  const open = () => unwrap(unwrap(plan.prepare({ inputs: {} }, { mode: 'sample' })).commit())
  const keys = new Map<string, string>()
  const rows: Control[] = []
  function visit(node: ViewNode) {
    const field = fields.get(node.source.part)!
    keys.set(field.id, node.key)
    rows.push(Object.freeze({ ...field, label: String(node.props.name ?? field.label) }))
    if (node.kind === 'group') node.children.forEach(visit)
  }
  const session = open()
  try {
    session.read()!.children.forEach(visit)
  } finally {
    session.dispose()
  }
  return Object.freeze({
    form,
    rows: Object.freeze(rows),
    dispatch(id: string, kind: 'activate' | 'edit', raw?: string | boolean) {
      const key = keys.get(id)
      if (!key) reject('panel.control', [id], '등록된 컨트롤이 없습니다.')
      const instance = open()
      try {
        const output = unwrap(instance.dispatch(key, kind, raw === undefined ? {} : { raw })).events[0]
        if (
          !output ||
          output.args.field !== id ||
          output.port !== (kind === 'activate' ? 'activate' : 'change')
        )
          reject('panel.output', [id], '컨트롤의 출력이 다릅니다.')
        return output
      } finally {
        instance.dispose()
      }
    },
  })
}

const compiled = new WeakMap<PanelDefinition, ReturnType<typeof compilePanel>>()
export function panelView(def: PanelDefinition) {
  if (!isDeclaredPanel(def)) return compilePanel(declarePanel(def))
  let plan = compiled.get(def)
  if (!plan) {
    plan = compilePanel(def)
    compiled.set(def, plan)
  }
  return plan
}
