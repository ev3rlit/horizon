import type { Notes } from './package'
import { refs, type Layout, type Workspace } from './workspace'
import type { DefinitionRef } from '../panels/definition'

const legacy = 'material-graph'
const materials = (ref?: DefinitionRef) => ref?.id === 'materials' && ref.version === 1

// Only recognize the original three tiles. A moved, resized or docked panel
// belongs to its author, so retain the layout and change its renderer alone.
function releaseCenter(layout: Layout, graphs: Set<string>, moved: Set<string>) {
  if ('ref' in layout) return
  if (layout.kind !== 'canvas') {
    for (const child of layout.children) releaseCenter(child, graphs, moved)
    return
  }
  for (const tile of layout.children) releaseCenter(tile.content, graphs, moved)
  const tileAt = (x: number, width: number) =>
    layout.children.find(
      (t) => t.position[0] === x && t.position[1] === 0 && t.size[0] === width && t.size[1] === 746,
    )
  const left = tileAt(0, 274),
    center = tileAt(286, 650),
    right = tileAt(948, 376)
  if (!left || !center || !right) return
  const side = left.content,
    tabs = center.content
  if (!('kind' in side) || side.kind !== 'tabs' || !('kind' in tabs) || tabs.kind !== 'tabs') return
  const [graph] = tabs.children
  if (!graph || !('ref' in graph) || !graphs.has(graph.ref)) return
  if (tabs.active > 0) side.active = side.children.length + tabs.active
  side.children.push(...tabs.children)
  left.size[0] = 280
  right.position[0] = 1160
  layout.children.splice(layout.children.indexOf(center), 1)
  moved.add(graph.ref)
}

// Assets are opaque to workspace loading. Translate only recognized positions
// from the former panel origin, retaining the graph, inputs and annotations.
function translateAsset(data: string) {
  try {
    const record = JSON.parse(data)
    if (record?.file?.kind !== 'material.graph' || record.file.version !== 1) return data
    const points = Object.values(record.layout.xy)
    if (!points.length) return data
    for (const point of points) {
      if (
        !Array.isArray(point) ||
        point.length !== 2 ||
        !point.every(Number.isFinite) ||
        point[0] < 0 ||
        point[0] > 1_000_000 - 286 ||
        point[1] < 0 ||
        point[1] > 1_000_000
      )
        return data
      point[0] += 286
    }
    const updated = JSON.stringify(record)
    return updated.length <= 8_388_608 ? updated : data
  } catch {
    return data
  }
}

/** Operates only on the freshly parsed v2 copies, before registry and origin validation. */
export function migrateMaterialPanels(workspace: Workspace, notes: Notes) {
  if (notes.definitions?.some((d) => d.id === legacy)) return
  const old = notes.tools.filter((t) => t.kind === legacy && t.version === 1)
  const ids = new Set(old.map((t) => t.id))
  if (ids.size) {
    const moved = new Set<string>()
    releaseCenter(workspace.layout, ids, moved)
    for (const tool of old) tool.kind = moved.has(tool.id) ? 'material-docs' : 'material-library'
    if (moved.size) for (const asset of notes.materials ?? []) asset.data = translateAsset(asset.data)
  }

  // An editor may already have replaced the graph renderer in its original slot.
  for (const origin of notes.origins ?? [])
    if (materials(origin.recipe))
      origin.tools = origin.tools.filter(
        (m) => m.local !== 'graph' || !workspace.objects.some((o) => o.id === m.id),
      )

  // Captured recipes may explicitly add the old panel or inherit it by local ID.
  for (const recipe of notes.recipes ?? []) {
    const local = new Set<string>()
    const moved = new Set<string>()
    for (const change of recipe.changes) {
      const member =
        change.kind === 'add' ? change.member : change.kind === 'override' ? change.patch : undefined
      if (member?.panel?.id === legacy && member.panel.version === 1) {
        member.panel.id = 'material-library'
        if (change.kind === 'add') local.add(change.member.id)
        if (change.kind === 'override') local.add(change.id)
      }
    }
    if (
      materials(recipe.base) &&
      !recipe.changes.some((c) => c.kind === 'add' && c.member.id === 'graph')
    ) {
      if (recipe.changes.some((c) => c.kind === 'arrange' && refs(c.layout).includes('graph'))) {
        recipe.changes.unshift({
          kind: 'add',
          member: { id: 'graph', panel: { id: 'material-docs', version: 1 } },
        })
        local.add('graph')
      } else recipe.changes = recipe.changes.filter((c) => !(c.kind === 'remove' && c.id === 'graph'))
    }
    if (!local.size) continue
    for (const change of recipe.changes)
      if (change.kind === 'arrange') releaseCenter(change.layout, local, moved)
    for (const change of recipe.changes)
      if (
        change.kind === 'add' &&
        moved.has(change.member.id) &&
        change.member.panel.id === 'material-library'
      )
        change.member.panel.id = 'material-docs'
  }
}
