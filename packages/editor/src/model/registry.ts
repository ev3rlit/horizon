import { readBoundPanel, type BoundPanel } from '../panels'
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
import { composeSurface, validateSurface } from '../panels/foundation'
import { materialPanels } from '../panels/material'
import { authorTools } from '../panels/game-tools'
import { inspectorPanel } from '../panels/inspector'
import { worldTemplates } from '../panels/authoring'
import { buildPanel } from '../panels/composer'
import type { Control } from '../panels/controls'
import type { ControlStep } from '../panels/definition'
import { contextPanel } from '../panels/context'
import { planPanel } from '../panels/plan-review'
import { propertyPanel, rowsOf } from '../panels/controls'
import {
  declarePanel,
  usesGenericControls,
  type PanelDefinition,
  type Values,
} from '../panels/definition'
export { declarePanel } from '../panels/definition'

export type Kind = string
export type Presentation = { id: string; kind: string; version: number; properties?: Values }
type Library = { definitions?: PanelDefinition[]; boundPanels?: BoundPanel[] }

// A placement descriptor is local to the registry. Only its validated source is portable.
const sources = new WeakMap<PanelDefinition, BoundPanel>()
const descriptors = new WeakMap<BoundPanel, PanelDefinition>()
export const boundSource = (definition: PanelDefinition) => sources.get(definition)
// A view setting is a placement reference only when declared by a bound tool.
export function remapView(
  definition: PanelDefinition,
  properties: Values | undefined,
  rename: (id: string) => string | undefined,
) {
  if (!boundSource(definition) || typeof properties?.view !== 'string') return
  const mapped = rename(properties.view)
  if (mapped) properties.view = mapped
  else delete properties.view
}
export function verifiedPanel(data: unknown, index: number) {
  if (typeof data === 'object' && data && descriptors.has(data as BoundPanel)) return data as BoundPanel
  const parsed = readBoundPanel(data)
  if (!parsed.ok) {
    const { code, message, path } = parsed.error
    reject(code, ['boundPanels', index, ...path], message ?? '패널 선언을 확인하세요.')
  }
  const panel = parsed.value
  const { id, version, title, size, plan } = panel
  const reads = Object.values(plan.reads)
  const has = (op: (typeof reads)[number]['op']) => reads.some((r) => r.op === op)
  const properties: PanelDefinition['properties'] = []
  const inputs: PanelDefinition['inputs'] = []
  const targets: PanelDefinition['targets'] = ['world']
  if (has('selection.entity')) {
    targets.push('entity')
    properties.push({ id: 'target', type: 'text' })
    inputs.push({ id: 'target', type: 'entity', clock: 'selection' })
  }
  if (has('selection.feature')) {
    targets.push('feature')
    inputs.push({ id: 'feature', type: 'feature', clock: 'selection' })
  }
  if (has('view.target')) properties.push({ id: 'view', type: 'text' })
  // Reading an existing execution does not grant ownership of the playback clock.
  const definition = declarePanel({
    id,
    version,
    title,
    size,
    renderer: 'bound',
    properties,
    inputs,
    targets,
  })
  sources.set(definition, panel)
  descriptors.set(panel, definition)
  return panel
}
const templates = [
  ...Object.values(worldTemplates),
  propertyPanel,
  ...authorTools,
  ...materialPanels,
  contextPanel,
  planPanel,
  ...trainingPanels,
]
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
  const panel = buildPanel(source, registryFor({ definitions: [...dependencies] }), inputs, base)
  // Check the whole graph including this root against the editor's nesting and identifier rules.
  new PanelRegistry([...dependencies, panel])
  return panel
}

/** Compose a panel and infer its contract from the controls and embedded panels. */
export function definePanel({
  rows,
  from,
  ...options
}: PanelOptions & { rows: readonly Control[]; from?: PanelDefinition }) {
  const steps = rows.map((row): ControlStep => ({ kind: 'add', row }))
  if (!from) return compose(options, steps)
  // A canonical reconstruction cannot change the identity or host contract.
  if (from.id === options.id && from.version === (options.version ?? 1)) {
    const copy = declarePanel({
      ...from,
      title: options.title,
      size: options.size ? [...options.size] : from.size,
      parts: steps,
    })
    const original = templates.find(({ id, version }) => id === copy.id && version === copy.version)
    if (options.inputs || options.dependencies || !original || !sameData(original, copy))
      reject('panel.duplicate', [options.id], '다른 ID 또는 다음 판본을 지정하세요.')
    // The original declaration owns the shared Foundation plan and its identity in the registry.
    return original
  }
  if (from.adapter || from.presentation) return fromTemplate(from, options, steps)
  return compose(options, steps, from)
}

function fromTemplate(base: PanelDefinition, options: PanelOptions, parts: ControlStep[]) {
  const { id, title, version = 1, size = base.size } = options
  if (options.inputs || options.dependencies || (id === base.id && version === base.version))
    reject('panel.adapter', [id], '원본의 연결 계약을 유지하고 다른 ID 또는 판본을 지정하세요.')
  const identity = { id, title, version, size: [...size] as [number, number] }
  const panel =
    base.presentation === 'inspector'
      ? inspectorPanel(identity, parts, base)
      : composeSurface(base, identity, parts)
  new PanelRegistry([panel])
  return panel
}

/** Preserve the ordered source chain while recalculating the contract from the resulting rows. */
export function derivePanel(base: PanelDefinition, options: PanelOptions, ...changes: ControlStep[]) {
  if (base.adapter || base.presentation === 'inspector')
    return fromTemplate(base, options, [...base.parts, ...changes])
  if (!usesGenericControls(base)) reject('panel.adapter', ['renderer'], '일반 컨트롤 패널을 지정하세요.')
  return compose(options, [...base.parts, ...changes], base)
}

/** Built-ins and consumers both compose public rows through definePanel. */
export const builtins = Object.freeze(
  templates.map((from) =>
    definePanel({
      from,
      id: from.id,
      title: from.title,
      version: from.version,
      rows: rowsOf(from).rows.map(({ item }) => item),
    }),
  ),
)
export const catalog = Object.fromEntries(
  builtins.filter((p) => Object.hasOwn(worldTemplates, p.id)).map((p) => [p.id, p]),
)
export const editorPanels: Readonly<Record<string, PanelDefinition>> = Object.freeze(
  Object.fromEntries(builtins.map((panel) => [panel.id, panel])),
)
export class PanelRegistry {
  private definitions = new Map<string, Map<number, PanelDefinition>>()
  constructor(extra: PanelDefinition[] = [], boundPanels: BoundPanel[] = []) {
    if (extra.length + boundPanels.length > 256)
      reject('library.limit', ['panels'], '사용자 패널은 256개까지 등록할 수 있습니다.')
    const bound = boundPanels.map((data, i) => descriptors.get(verifiedPanel(data, i))!)
    for (const input of [...builtins, ...extra, ...bound]) {
      const def = builtins.includes(input) || bound.includes(input) ? input : declarePanel(input)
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
      if (def.adapter) validateSurface(def, editorPanels[def.adapter.id])
      else if (
        !builtins.includes(input) &&
        !boundSource(def) &&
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
        if (!usesGenericControls(child))
          reject('control.adapter', source, '공통 컨트롤 패널만 포함할 수 있습니다.')
        const dimensions = visit(child)
        count += dimensions.count
        depth = Math.max(depth, 1 + dimensions.depth)
        if (depth > 12 || count > 512)
          reject('control.limit', [name, ...source], '중첩 깊이 12와 전체 요소 512개 한도를 확인하세요.')
        for (const setting of child.properties) {
          // An entity port carries its own selection value, never a sibling's setting.
          if (
            item.inputs.some((p) => p.type === 'entity' && p.id === setting.id) &&
            !child.inputs.some((p) => p.id === setting.id)
          )
            reject(
              'control.property',
              [name, ...source],
              '공개 입력과 다른 속성 이름을 사용하세요. ' + setting.id,
            )
          if (!item.properties.some((prop) => sameData(prop, setting)))
            reject(
              'control.property',
              [name, ...source],
              '포함한 패널의 속성과 범위를 공개하세요. ' + setting.id,
            )
        }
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
const noDefinitions: PanelDefinition[] = []
const noBound: BoundPanel[] = []
const cache = new WeakMap<PanelDefinition[], WeakMap<BoundPanel[], PanelRegistry>>()
export function registryFor({ definitions = noDefinitions, boundPanels = noBound }: Library = {}) {
  if (!definitions.length && !boundPanels.length) return standard
  const group = cache.get(definitions) ?? new WeakMap<BoundPanel[], PanelRegistry>()
  const existing = group.get(boundPanels)
  if (existing) return existing
  const registry = new PanelRegistry(definitions, boundPanels)
  if (
    (definitions === noDefinitions || Object.isFrozen(definitions)) &&
    (boundPanels === noBound || Object.isFrozen(boundPanels))
  ) {
    group.set(boundPanels, registry)
    cache.set(definitions, group)
  }
  return registry
}
export function newId(ws: Workspace, kind: string) {
  kind = kind.slice(0, 58)
  let i = 1
  while (ws.objects.some((t) => t.id === kind + '-' + i)) i++
  return kind + '-' + i
}
function createSlot(
  ws: Workspace,
  entry: PanelDefinition,
  id: string,
  firstScope = 'scene',
  independent?: ReadonlySet<string>,
): Tool {
  const kind = entry.id
  const primary = ws.objects.find(
    (t): t is Extract<Tool, { kind: 'viewport' }> => t.kind === 'viewport' && !independent?.has(t.id),
  )
  const scope = primary?.selectionScope ?? firstScope
  return entry.base === 'viewport'
    ? {
        id,
        kind: 'viewport',
        document: 'world',
        selectionScope: entry.adapter?.id === 'play' ? id : scope,
      }
    : {
        id,
        kind: 'inspector',
        document: 'world',
        target:
          primary &&
          (entry.targets.includes('feature') || Object.hasOwn(catalog, entry.adapter?.id ?? kind))
            ? { kind: 'selection', scope }
            : { kind: 'feature', id: 'unselected' },
      }
}
export function createTool(
  ws: Workspace,
  entry: PanelDefinition,
  position?: Pair,
  as?: string,
  {
    path = [],
    firstScope,
    independent,
  }: { path?: readonly number[]; firstScope?: string; independent?: ReadonlySet<string> } = {},
) {
  const id = as ?? newId(ws, entry.id)
  const tool = createSlot(ws, entry, id, firstScope, independent)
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
