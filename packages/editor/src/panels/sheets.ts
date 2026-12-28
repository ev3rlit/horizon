import { sameData } from '../../../engine/src/declarations'
import type { World } from '../../../engine/src/world'
import type { Desk } from '../model/package'
import { reject } from '../model/edit'
import { registryFor, newId, remapView } from '../model/registry'
import {
  allSheets,
  composeDesk,
  deckOf,
  scopeOf,
  remap,
  nextInfo,
  freshScope,
  placeTab,
} from '../model/canvases'
import {
  defineWorkspace,
  mapAt,
  nextPosition,
  type Layout,
  type Pair,
  type Tool,
} from '../model/workspace'
import { remapWires } from './bindings'
import {
  CanvasLibrary,
  derive,
  declareCanvas,
  keyOf,
  standalone,
  type Plan,
  type Change,
  type Member,
} from './recipes'
import { featurePort, type DefinitionRef } from './definition'

export type Targets = Record<string, string>
export function libraryFor(desk: Desk) {
  return new CanvasLibrary(desk.notes.recipes, registryFor(desk.notes))
}
function instantiate(desk: Desk, key: DefinitionRef, targets: Targets, world: World) {
  const registry = registryFor(desk.notes)
  const library = libraryFor(desk),
    plan = library.get(key)
  const title = library.all.find((t) => t.id === key.id && t.version === key.version)!.title
  for (const [input, type] of Object.entries(plan.inputs)) {
    const name = Object.hasOwn(targets, input) ? targets[input] : undefined
    if (
      !name ||
      (type === 'feature' && !world.architecture.features.some((f) => f.id === name)) ||
      (type === 'entity' && !world.simulation?.game.entities.some((e) => e.id === name))
    )
      reject('canvas.unbound', ['inputs', input], '연결할 대상을 선택하세요. ' + input)
  }
  const objects = [...desk.workspace.objects]
  const notes = structuredClone(desk.notes)
  const ids = new Map<string, string>(),
    scopes = new Map<string, string>()
  const scope = (name: string) => {
    if (!scopes.has(name)) scopes.set(name, freshScope(objects, 1, [...scopes.values()]))
    return scopes.get(name)!
  }
  for (const m of plan.members) {
    const d = registry.get(m.panel.id, m.panel.version)
    const id = newId({ ...desk.workspace, objects }, d.id)
    ids.set(m.id, id)
    let pin: string | undefined
    const properties = { ...m.properties }
    for (const [port, name] of Object.entries(m.pins ?? {})) {
      if (d.inputs.find((p) => p.id === port)?.type === 'feature') pin = targets[name]
      else properties[port] = targets[name]
    }
    const source = plan.bindings.find((w) => w.to.tool === m.id && w.to.port === featurePort(d))
    const view = source && plan.members.find((t) => t.id === source.from.tool)
    const follow =
      m.scope ??
      (view && registry.get(view.panel.id, view.panel.version).base === 'viewport'
        ? (view.scope ?? 'scene')
        : undefined)
    const t: Tool =
      d.base === 'viewport'
        ? { id, kind: 'viewport', document: 'world', selectionScope: scope(m.scope ?? 'scene') }
        : {
            id,
            kind: 'inspector',
            document: 'world',
            target:
              !pin && follow
                ? { kind: 'selection', scope: scope(follow) }
                : { kind: 'feature', id: pin ?? 'unselected' },
          }
    objects.push(t)
    const configured = Object.keys(properties).length > 0
    if (d.id !== d.base || configured)
      notes.tools.push({ id, kind: d.id, version: d.version, ...(configured && { properties }) })
  }
  for (const t of notes.tools.slice(desk.notes.tools.length))
    remapView(registry.get(t.kind, t.version), t.properties, (local) => ids.get(local))
  const layout = structuredClone(plan.layout)
  remap(layout, ids)
  if (plan.bindings.length) (notes.bindings ??= []).push(...remapWires(plan.bindings, ids))
  return { layout, objects, notes, ids, title }
}

// Expand only the recipe's local IDs. Existing tools, wires and sheet provenance stay intact.
export function insertRecipe(
  desk: Desk,
  at: string,
  key: DefinitionRef,
  targets: Targets,
  world: World,
  position?: Pair,
  path: readonly number[] = [],
) {
  const tree = deckOf(desk)
  const sheet = allSheets(tree).find((s) => s.id === at)
  if (!sheet) reject('canvas.missing', ['sheet'], '삽입할 캔버스를 찾을 수 없습니다.')
  const { layout, objects, notes, ids } = instantiate(desk, key, targets, world)
  const place = (node: Layout): Layout => {
    if (!('kind' in node) || node.kind !== 'canvas') {
      if (path.length || position) reject('canvas.target', ['layout'], '캔버스 위치가 변경되었습니다.')
      return { kind: 'split', axis: 'horizontal', ratio: 0.5, children: [node, layout] }
    }
    const incoming =
      'kind' in layout && layout.kind === 'canvas'
        ? layout.children
        : [{ content: layout, position: [0, 0] as Pair, size: [900, 620] as Pair }]
    const [x, y] = position ?? nextPosition(node)
    const dx = x - Math.min(...incoming.map((t) => t.position[0]))
    const dy = y - Math.min(...incoming.map((t) => t.position[1]))
    return {
      kind: 'canvas',
      children: [
        ...node.children,
        ...incoming.map((tile) => ({
          ...tile,
          position: [tile.position[0] + dx, tile.position[1] + dy] as Pair,
        })),
      ],
    }
  }
  sheet.layout = mapAt(sheet.layout, path, place)
  return { ids, desk: composeDesk(desk.workspace, tree, objects, notes) }
}

export function launchSheet(desk: Desk, at: string, key: DefinitionRef, targets: Targets, world: World) {
  const { layout, objects, notes, ids, title } = instantiate(desk, key, targets, world)
  const sheet = nextInfo(desk).id
  const tree = placeTab(deckOf(desk), { id: sheet, title, layout }, at, 'after')
  ;(notes.origins ??= []).push({
    sheet,
    recipe: keyOf(key),
    tools: [...ids].map(([local, id]) => ({ local, id })),
  })
  return { sheet, ids, desk: composeDesk(desk.workspace, tree, objects, notes) }
}

function unique(name: string, names: Set<string>) {
  let local = name.slice(0, 60),
    n = 1
  while (names.has(local)) local = name.slice(0, 60) + '-' + n++
  names.add(local)
  return local
}
function difference(next: Plan, base: Plan): Change[] {
  const result: Change[] = []
  for (const old of base.bindings)
    if (!next.bindings.some((w) => sameData(old, w))) result.push({ kind: 'unbind', to: old.to })
  for (const m of base.members)
    if (!next.members.some((n) => n.id === m.id)) result.push({ kind: 'remove', id: m.id })
  for (const member of next.members) {
    const prior = base.members.find((n) => n.id === member.id)
    if (prior && sameData(prior, member)) continue
    if (!prior || (prior.scope && !member.scope)) {
      if (prior) result.push({ kind: 'remove', id: prior.id })
      result.push({ kind: 'add', member })
    } else {
      const { id, ...patch } = member
      if (prior.pins && !patch.pins) patch.pins = {}
      if (prior.properties && !patch.properties) patch.properties = {}
      result.push({ kind: 'override', id, patch })
    }
  }
  if (!sameData(next.layout, base.layout)) result.push({ kind: 'arrange', layout: next.layout })
  for (const wire of next.bindings)
    if (!base.bindings.some((w) => sameData(wire, w))) result.push({ kind: 'bind', wire })
  return result
}
export function captureSheet(
  desk: Desk,
  sheet: string,
  id: string,
  title: string,
  base?: DefinitionRef,
  version = 1,
) {
  const workspace = scopeOf(desk, sheet),
    registry = registryFor(desk.notes)
  const origin = desk.notes.origins?.find((s) => s.sheet === sheet)
  const library = libraryFor(desk)
  const original = origin && library.get(origin.recipe)
  const source = base && library.get(base)
  const ids = new Map<string, string>(),
    names = new Set<string>()
  for (const mapping of origin?.tools ?? []) {
    ids.set(mapping.id, mapping.local)
    names.add(mapping.local)
  }
  for (const t of workspace.objects) if (!ids.has(t.id)) ids.set(t.id, unique(t.id, names))
  const targets: Targets = {},
    used = new Set<string>()
  const scopes = new Map<string, string>()
  function scene(name: string) {
    if (!scopes.has(name)) scopes.set(name, scopes.size ? 'scene-' + (scopes.size + 1) : 'scene')
    return scopes.get(name)!
  }
  const members = workspace.objects.map((t): Member => {
    const meta = desk.notes.tools.find((m) => m.id === t.id)
    const d = registry.get(meta?.kind ?? t.kind, meta?.version)
    const local = ids.get(t.id)!
    const prior = original?.members.find((m) => m.id === local)
    const member: Member = { id: local, panel: keyOf(d) }
    const pins: Record<string, string> = {}
    const pin = (port: string, value: string) => {
      const existing = prior?.pins?.[port]
      const name =
        existing && (!used.has(existing) || targets[existing] === value)
          ? existing
          : unique(local + '-' + port, used)
      pins[port] = name
      used.add(name)
      targets[name] = value
    }
    const properties = { ...meta?.properties }
    remapView(d, properties, (view) => ids.get(view))
    const structure = featurePort(d)
    const wired = (port: string) =>
      desk.notes.bindings?.some((w) => w.to.tool === t.id && w.to.port === port)
    for (const input of d.inputs) {
      const value = properties[input.id]
      if (typeof value === 'string' && value && !wired(input.id)) pin(input.id, value)
      delete properties[input.id]
    }
    if (t.kind === 'viewport') {
      const scope = scene(t.selectionScope)
      if (scope !== 'scene') member.scope = scope
    } else if (structure && !wired(structure)) {
      if (t.target.kind === 'feature') pin(structure, t.target.id)
      else member.scope = scene(t.target.scope)
    }
    if (Object.keys(pins).length) member.pins = pins
    if (Object.keys(properties).length) member.properties = properties
    return member
  })
  const layout = structuredClone(workspace.layout)
  remap(layout, ids)
  for (const edge of desk.notes.bindings ?? []) {
    if (ids.has(edge.to.tool) !== ids.has(edge.from.tool))
      reject('canvas.cross', ['bindings', edge.to.tool], '다른 캔버스와의 연결을 먼저 해제하세요.')
  }
  const plan = { members, layout, bindings: remapWires(desk.notes.bindings ?? [], ids), inputs: {} }
  const recipe =
    base && source
      ? declareCanvas({ ...derive(base, id, title, version), changes: difference(plan, source) })
      : standalone(plan, id, title, version)
  new CanvasLibrary([...(desk.notes.recipes ?? []), recipe], registry)
  return { recipe, targets }
}

// Replacement preserves the layout slot, never an incompatible connection.
// The editor checks pending drafts and releases the previous renderer.
export function replaceMember(desk: Desk, id: string, key: DefinitionRef): Desk {
  const panel = registryFor(desk.notes).get(key.id, key.version)
  const tool = desk.workspace.objects.find((t) => t.id === id)
  if (!tool) reject('canvas.slot', ['objects', id], '교체할 도구를 찾을 수 없습니다.')
  const objects = desk.workspace.objects.map((t) =>
    t.id !== id
      ? t
      : panel.base === t.kind
        ? t
        : panel.base === 'viewport'
          ? {
              id,
              kind: 'viewport',
              document: 'world',
              selectionScope: freshScope(desk.workspace.objects),
            }
          : { id, kind: 'inspector', document: 'world', target: { kind: 'feature', id: 'unselected' } },
  )
  const workspace = defineWorkspace({ ...desk.workspace, objects })
  const tools = desk.notes.tools.filter((t) => t.id !== id)
  if (panel.base !== panel.id) tools.push({ id, kind: panel.id, version: panel.version })
  const notes = { ...desk.notes, tools }
  if (notes.bindings)
    notes.bindings = notes.bindings.filter((w) => w.from.tool !== id && w.to.tool !== id)
  return { workspace, notes }
}
