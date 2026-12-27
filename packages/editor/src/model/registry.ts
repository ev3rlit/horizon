import {
  changeWorkspace,
  mapAt,
  nextPosition,
  type Pair,
  type Workspace,
  type Tool,
  type Layout,
} from './workspace'
import { sameData } from '../../../engine/src/declarations'
import { reject } from './edit'
import { trainingPanels } from '../panels/training'
import { authorTools } from '../panels/game-tools'
import { contextPanel } from '../panels/context'
import { planPanel } from '../panels/plan-review'
import { propertyPanel, rowsOf } from '../panels/controls'
import { declarePanel, type PanelDefinition, type Values } from '../panels/definition'
export { declarePanel } from '../panels/definition'

function spec(title: string, base: Tool['kind'], size: Pair, ...commands: string[]) {
  return { title, base, size, commands: ['dock', 'duplicate', 'close', ...commands] }
}
// A presentation augments a CLI tool, never its layout schema. All tool names
// and commands are data; only the browser registry knows the TSX implementation.
const legacy = {
  viewport: spec('월드 뷰포트', 'viewport', [860, 560], 'select', 'camera', 'seek', 'play', 'translate'),
  inspector: spec('인스펙터', 'inspector', [360, 360], 'target', 'field', 'translate', 'remove'),
  hierarchy: spec(
    '계층',
    'inspector',
    [340, 460],
    'select',
    'focus',
    'copyFeature',
    'translate',
    'append',
    'remove',
  ),
  assets: spec('에셋 · 재질', 'inspector', [380, 480], 'parameter'),
  declaration: spec('선언 편집기', 'inspector', [570, 590], 'replace', 'validate', 'inspect'),
  signals: spec('신호 연결', 'inspector', [540, 600], 'validate', 'connect'),
  play: spec('독립 플레이', 'viewport', [760, 520], 'seek', 'play', 'send', 'reset'),
  terrain: spec('지형 · 조명', 'inspector', [385, 530], 'parameter'),
  shader: spec('표면 셰이더', 'inspector', [400, 550], 'parameter'),
  timeline: spec('카메라 타임라인', 'inspector', [450, 550], 'seek', 'keyframe'),
  rules: spec('행동 규칙', 'inspector', [435, 510], 'toggle', 'replace'),
  ui: spec('게임 UI', 'inspector', [445, 580], 'present', 'inspect'),
  profiler: spec('실행 정보', 'inspector', [420, 480], 'inspect'),
} as const
export type Kind = string
export type Presentation = { id: string; kind: string; version: number; properties?: Values }
export const catalog = Object.fromEntries(
  Object.entries(legacy).map(([id, spec]) => {
    const picks = ['viewport', 'hierarchy'].includes(id)
    const edits = spec.commands.some((c) =>
      ['field', 'replace', 'translate', 'parameter', 'keyframe', 'connect'].includes(c),
    )
    const follows = ['inspector', 'hierarchy'].includes(id)
    return [
      id,
      declarePanel({
        id,
        version: 1,
        renderer: id,
        ...spec,
        targets: follows ? ['feature', 'selection'] : ['world'],
        capabilities: [
          'read',
          ...(picks ? ['select' as const] : []),
          ...(edits ? ['edit' as const] : []),
          ...(spec.commands.includes('play') ? ['run' as const] : []),
        ],
        inputs: follows ? [{ id: 'target', type: 'feature', clock: 'selection' }] : [],
        outputs: picks ? [{ id: 'selection', type: 'feature', clock: 'selection' }] : [],
      }),
    ]
  }),
) as Record<string, PanelDefinition>

type Library = { definitions?: PanelDefinition[] }
export const builtins = [
  ...Object.values(catalog),
  propertyPanel,
  ...authorTools,
  contextPanel,
  planPanel,
  ...trainingPanels,
]
export class PanelRegistry {
  private definitions = new Map<string, Map<number, PanelDefinition>>()
  constructor(extra: PanelDefinition[] = []) {
    for (const input of [...builtins, ...extra]) {
      const def = builtins.includes(input) ? input : declarePanel(input)
      const versions = this.definitions.get(def.id) ?? new Map<number, PanelDefinition>()
      if (
        versions.has(def.version) ||
        (!builtins.includes(input) && builtins.some((p) => p.id === def.id))
      )
        reject(
          'panel.duplicate',
          ['definitions', def.id, 'version'],
          '이미 등록된 패널입니다. ' + def.id,
        )
      if (
        !builtins.includes(input) &&
        (def.renderer !== 'controls' ||
          def.base !== 'inspector' ||
          [...def.inputs, ...def.outputs].some((p) => p.type === 'reference'))
      )
        reject(
          'panel.extension',
          ['definitions', def.id, 'renderer'],
          '사용할 수 없는 확장입니다. ' + def.renderer,
        )
      rowsOf(def)
      versions.set(def.version, def)
      this.definitions.set(def.id, versions)
    }
    const visiting = new Set<string>(),
      done = new Map<string, { count: number; depth: number }>()
    const visit = (item: PanelDefinition): { count: number; depth: number } => {
      const name = item.id + '@' + item.version
      const previous = done.get(name)
      if (previous) return previous
      if (visiting.has(name))
        reject('panel.cycle', [name, 'dependencies'], '패널을 순환 포함할 수 없습니다. ' + name)
      visiting.add(name)
      for (const [i, d] of item.dependencies.entries())
        visit(this.get(d.id, d.version, [name, 'dependencies', i]))
      const { rows } = rowsOf(item)
      let count = rows.length,
        depth = 1
      for (const { item: row, source } of rows) {
        if (!row.panel) continue
        const child = this.get(row.panel.id, row.panel.version)
        if (child.renderer !== 'controls')
          reject('control.adapter', source, '공통 컨트롤 패널만 포함할 수 있습니다.')
        const dimensions = visit(child)
        count += dimensions.count
        depth = Math.max(depth, 1 + dimensions.depth)
        if (depth > 12 || count > 512)
          reject('control.limit', [name, ...source], '중첩 깊이 12와 전체 요소 512개 한도를 확인하세요.')
        for (const setting of child.properties)
          if (!item.properties.some((prop) => sameData(prop, setting)))
            reject(
              'control.property',
              [name, ...source],
              '포함한 패널의 속성과 범위를 공개하세요. ' + setting.id,
            )
        for (const input of child.inputs)
          if (
            !item.inputs.some(
              (p) => p.id === input.id && p.type === input.type && p.clock === input.clock,
            )
          )
            reject('control.input', [name, ...source], '포함한 패널의 입력을 공개하세요. ' + input.id)
      }
      visiting.delete(name)
      done.set(name, { count, depth })
      return { count, depth }
    }
    for (const d of this.all()) visit(d)
  }
  all() {
    return Array.from(this.definitions.values()).flatMap((m) => [...m.values()])
  }
  get(id: string, version?: number, path: (string | number)[] = []) {
    const versions = this.definitions.get(id)
    if (!versions) reject('package.extension', [...path, 'kind'], '등록되지 않은 도구입니다. ' + id)
    const def = versions.get(version ?? Math.max(...versions.keys()))
    if (!def)
      reject(
        'package.version',
        [...path, 'version'],
        '지원하지 않는 도구 버전입니다. ' + id + '@' + version,
      )
    return def
  }
}
const standard = new PanelRegistry()
const cache = new WeakMap<PanelDefinition[], PanelRegistry>()
export function registryFor({ definitions }: Library = {}) {
  if (!definitions?.length) return standard
  const existing = cache.get(definitions)
  if (existing) return existing
  const registry = new PanelRegistry(definitions)
  if (Object.isFrozen(definitions)) cache.set(definitions, registry)
  return registry
}
export function newId(ws: Workspace, kind: string) {
  kind = kind.slice(0, 58)
  let i = 1
  while (ws.objects.some((t) => t.id === kind + '-' + i)) i++
  return kind + '-' + i
}
function createSlot(ws: Workspace, entry: PanelDefinition, id: string, firstScope = 'scene'): Tool {
  const kind = entry.id
  const primary = ws.objects.find((t) => t.kind === 'viewport')
  const scope = primary?.selectionScope ?? firstScope
  return entry.base === 'viewport'
    ? { id, kind: 'viewport', document: 'world', selectionScope: kind === 'play' ? id : scope }
    : {
        id,
        kind: 'inspector',
        document: 'world',
        target:
          primary && (entry.targets.includes('feature') || Object.hasOwn(catalog, kind))
            ? { kind: 'selection', scope }
            : { kind: 'feature', id: 'unselected' },
      }
}
export function createTool(
  ws: Workspace,
  entry: PanelDefinition,
  position?: Pair,
  as?: string,
  { path = [], firstScope }: { path?: readonly number[]; firstScope?: string } = {},
) {
  const id = as ?? newId(ws, entry.id)
  const tool = createSlot(ws, entry, id, firstScope)
  const root = ws.layout
  let workspace: Workspace
  if (path.length) {
    const layout = mapAt(root, path, (board) => {
      if (!('kind' in board) || board.kind !== 'canvas')
        return reject('canvas.target', ['layout', ...path], '삽입할 캔버스를 찾을 수 없습니다.')
      const tile = { position: position ?? nextPosition(board), size: entry.size, content: { ref: id } }
      return { kind: 'canvas', children: [...board.children, tile] }
    })
    workspace = changeWorkspace(ws, [{ kind: 'replace', layout, objects: [...ws.objects, tool] }])
  } else if ('kind' in root && root.kind === 'canvas') {
    workspace = changeWorkspace(ws, [
      { kind: 'add', tool, position: position ?? nextPosition(root), size: entry.size },
    ])
  } else {
    const layout: Layout = {
      kind: 'split',
      axis: 'horizontal',
      ratio: 0.64,
      children: [root, { ref: id }],
    }
    workspace = changeWorkspace(ws, [{ kind: 'replace', layout, objects: [...ws.objects, tool] }])
  }
  return { id, workspace }
}
