import { z } from 'zod'
import { remapWires } from '../panels/bindings'
import { EngineFault } from '../../../engine/src/result'
import type { Desk, Notes } from './package'
import { reject } from './edit'
import { newId, registryFor, remapView } from './registry'
import {
  changeWorkspace,
  defineWorkspace,
  refs,
  type Workspace,
  type Tool,
  type Layout,
} from './workspace'

const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const title = z.string().trim().min(1).max(64)
export const tabInfo = z.strictObject({ id, title })
const edge = z.enum(['left', 'right', 'top', 'bottom'])
const place = z.enum(['before', 'after', ...edge.options])
export const tabCommand = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('transfer'),
    tool: id,
    to: id.optional(),
    title: title.optional(),
    copy: z.boolean().optional(),
    pin: z.string().min(1).optional(),
    follow: id.optional(),
    dock: z.strictObject({ to: id, side: z.enum([...edge.options, 'tab']) }).optional(),
  }),
  z.strictObject({
    kind: z.literal('open'),
    at: id,
    tool: id,
    version: z.int().positive().optional(),
    as: id,
    title: title.optional(),
    pin: z.string().min(1).optional(),
    side: edge.optional(),
  }),
  z.strictObject({
    kind: z.literal('new'),
    at: id,
    copy: z.boolean().optional(),
    side: edge.optional(),
  }),
  z.strictObject({ kind: z.literal('move'), id, to: id, side: place }),
  z.strictObject({ kind: z.literal('rename'), id, title }),
  z.strictObject({ kind: z.literal('close'), id }),
  z.strictObject({ kind: z.literal('join'), id }),
  z.strictObject({ kind: z.literal('select'), id }),
  z.strictObject({
    kind: z.literal('ratio'),
    id,
    path: z.array(z.union([z.literal(0), z.literal(1)])).max(24),
    ratio: z.number().gt(0).lt(1),
  }),
])
export type TabCommand = z.output<typeof tabCommand>
export type TabPlacement = z.output<typeof place>
type TabInfo = z.output<typeof tabInfo>
export type Sheet = TabInfo & { layout: Layout }
export type Group = { kind: 'tabs'; active: number; children: Sheet[] }
export type Deck =
  Group | { kind: 'split'; axis: 'horizontal' | 'vertical'; ratio: number; children: [Deck, Deck] }
const label = (n: number) => ({ id: 'canvas-' + n, title: '캔버스 ' + n })
const group = (sheet: Sheet): Group => ({ kind: 'tabs', active: 0, children: [sheet] })
const invalid = (message: string): never => reject('canvas.tabs', ['notes', 'tabs'], message)
export const allGroups = (node: Deck): Group[] =>
  node.kind === 'tabs' ? [node] : node.children.flatMap(allGroups)
export const allSheets = (node: Deck) => allGroups(node).flatMap((g) => g.children)
export const visibleSheets = (node: Deck) => allGroups(node).map((g) => g.children[g.active])

// The presentation is transient. The same projection drives tab traversal
// and rendering, without changing the layout that is saved or undone.
export type GroupView = 'all' | 'compact' | 'maximized'
export function displayDeck(tree: Deck, focused: string, mode: GroupView): Deck {
  if (mode === 'compact') {
    const children = allSheets(tree)
    return {
      kind: 'tabs',
      children,
      active: Math.max(
        0,
        children.findIndex((t) => t.id === focused),
      ),
    }
  }
  if (mode === 'maximized')
    return allGroups(tree).find((g) => g.children[g.active].id === focused) ?? tree
  return tree
}

// Only titles and stable IDs are editor metadata. Group shape, tab ordering,
// active indices, ratios and every tool reference live in the CLI layout.
function rawGroups(layout: Layout): boolean {
  if ('ref' in layout || layout.kind === 'canvas') return false
  return layout.kind === 'split'
    ? layout.children.every(rawGroups)
    : layout.children.every((n) => 'kind' in n && n.kind === 'canvas')
}
// A raw CLI tab can follow a viewport in a different branch. Keep that
// whole layout editable as one page if its children aren't standalone.
// Each committed workspace is a fresh CLI value, including after edits.
const independent = new WeakMap<Workspace, boolean>()
function independentPages(workspace: Workspace, tree: Deck) {
  const prior = independent.get(workspace)
  if (prior !== undefined) return prior
  try {
    for (const page of allSheets(tree)) defineWorkspace(subset(workspace, page))
  } catch (error) {
    if (!(error instanceof EngineFault) || error.data.code !== 'workspace.scope') throw error
    independent.set(workspace, false)
    return false
  }
  independent.set(workspace, true)
  return true
}
export function deckOf({ workspace, notes }: Desk): Deck {
  const { layout } = workspace
  const info = notes.tabs
  if (!info && !rawGroups(layout)) return group({ ...label(1), layout })
  let i = 0
  const visit = (n: Layout): Deck => {
    if ('ref' in n || n.kind === 'canvas') return invalid('캔버스 그룹의 탭 구성을 확인하세요.')
    if (n.kind === 'split') return { ...n, children: [visit(n.children[0]), visit(n.children[1])] }
    return {
      kind: 'tabs',
      active: n.active,
      children: n.children.map((layout) => {
        const item = info?.[i] ?? label(i + 1)
        i++
        return { ...item, layout }
      }),
    }
  }
  const tree = visit(layout)
  if (!info && !independentPages(workspace, tree)) return group({ ...label(1), layout })
  if (info && info.length !== i) invalid('캔버스 탭과 제목의 개수가 다릅니다.')
  return tree
}
function leaf(tree: Deck, id: string) {
  const tabs = allGroups(tree).find((g) => g.children.some((t) => t.id === id))
  if (!tabs) return invalid('캔버스를 찾을 수 없습니다. ' + id)
  const index = tabs.children.findIndex((t) => t.id === id)
  return { tabs, index, sheet: tabs.children[index] }
}
export function pageFor(desk: Desk, tool: string) {
  return (
    allSheets(deckOf(desk)).find((t) => refs(t.layout).includes(tool)) ??
    invalid('도구가 속한 캔버스가 없습니다. ' + tool)
  )
}
function subset(workspace: Workspace, sheet: Sheet): Workspace {
  if (sheet.layout === workspace.layout) return workspace
  const ids = new Set(refs(sheet.layout))
  return { ...workspace, objects: workspace.objects.filter((t) => ids.has(t.id)), layout: sheet.layout }
}
export function scopeOf(desk: Desk, id: string) {
  return subset(desk.workspace, leaf(deckOf(desk), id).sheet)
}
export function validateTabs(desk: Desk) {
  const sheets = allSheets(deckOf(desk))
  const ids = new Set<string>()
  for (const sheet of sheets) {
    if (ids.has(sheet.id)) invalid('캔버스 ID가 중복됩니다. ' + sheet.id)
    ids.add(sheet.id)
    if (desk.notes.tabs) defineWorkspace(subset(desk.workspace, sheet))
  }
  for (const spot of desk.notes.bookmarks)
    if (!ids.has(spot.canvas ?? label(1).id)) invalid('북마크의 캔버스를 찾을 수 없습니다.')
}
export function composeDesk(base: Workspace, tree: Deck, objects: Tool[], notes: Notes): Desk {
  const sheets = allSheets(tree)
  const single =
    sheets.length === 1 && sheets[0].id === label(1).id && sheets[0].title === label(1).title
  const encode = (node: Deck): Layout =>
    node.kind === 'tabs'
      ? { kind: 'tabs', active: node.active, children: node.children.map((t) => t.layout) }
      : { ...node, children: [encode(node.children[0]), encode(node.children[1])] }
  const layout = single ? sheets[0].layout : encode(tree)
  const meta = { ...notes }
  if (meta.origins) {
    meta.origins = meta.origins.flatMap((origin) => {
      const sheet = sheets.find((s) => s.id === origin.sheet)
      if (!sheet) return []
      const local = new Set(refs(sheet.layout))
      return [{ ...origin, tools: origin.tools.filter((t) => local.has(t.id)) }]
    })
    if (!meta.origins.length) delete meta.origins
  }
  if (single) delete meta.tabs
  else meta.tabs = sheets.map(({ id, title }) => ({ id, title }))
  return { workspace: changeWorkspace(base, [{ kind: 'replace', objects, layout }]), notes: meta }
}

// Apply the existing CLI algebra to one page. Revalidate the full composition
// afterwards, so colliding IDs cannot be hidden by a tab or a split.
export function inSheet(desk: Desk, id: string, edit: (workspace: Workspace) => Workspace): Desk {
  const tree = deckOf(desk)
  const { sheet } = leaf(tree, id)
  const page = subset(desk.workspace, sheet)
  const result = edit(page)
  if (page === desk.workspace) return { workspace: result, notes: desk.notes }
  const ids = new Set(page.objects.map((t) => t.id))
  const updates = new Map(result.objects.map((t) => [t.id, t]))
  const objects = desk.workspace.objects.flatMap((t) =>
    !ids.has(t.id) ? [t] : updates.has(t.id) ? [updates.get(t.id)!] : [],
  )
  objects.push(...result.objects.filter((t) => !ids.has(t.id)))
  sheet.layout = result.layout
  return composeDesk(desk.workspace, tree, objects, desk.notes)
}
function replaceGroup(root: Deck, at: Group, next: Deck): Deck {
  if (root === at) return next
  if (root.kind === 'tabs') return root
  return {
    ...root,
    children: [replaceGroup(root.children[0], at, next), replaceGroup(root.children[1], at, next)],
  }
}
function remove(root: Deck, from: ReturnType<typeof leaf>): Deck {
  const { tabs, index } = from
  tabs.children.splice(index, 1)
  if (tabs.active > index || tabs.active >= tabs.children.length) tabs.active--
  const prune = (node: Deck): Deck | undefined => {
    if (node.kind === 'tabs') return node.children.length ? node : undefined
    const a = prune(node.children[0]),
      b = prune(node.children[1])
    return a && b ? { ...node, children: [a, b] } : (a ?? b)
  }
  return prune(root) ?? invalid('마지막 캔버스는 닫을 수 없습니다.')
}
export function placeTab(root: Deck, sheet: Sheet, to: string, side: TabPlacement): Deck {
  const { tabs, index } = leaf(root, to)
  if (side === 'before' || side === 'after') {
    tabs.active = index + Number(side === 'after')
    tabs.children.splice(tabs.active, 0, sheet)
    return root
  }
  const next = group(sheet)
  return replaceGroup(root, tabs, {
    kind: 'split',
    axis: side === 'left' || side === 'right' ? 'horizontal' : 'vertical',
    ratio: 0.5,
    children: side === 'left' || side === 'top' ? [next, tabs] : [tabs, next],
  })
}
export function remap(node: Layout, ids: Map<string, string>) {
  if ('ref' in node) node.ref = ids.get(node.ref)!
  else if (node.kind === 'canvas') node.children.forEach((t) => remap(t.content, ids))
  else node.children.forEach((n) => remap(n, ids))
}
export function nextInfo(desk: Desk) {
  const pages = allSheets(deckOf(desk))
  let number = 1
  while (pages.some((t) => t.id === label(number).id || t.title === label(number).title)) number++
  return label(number)
}
export function freshScope(items: Tool[], n = 1, reserved: string[] = []) {
  while (
    reserved.includes('scene-' + n) ||
    items.some((o) => o.kind === 'viewport' && o.selectionScope === 'scene-' + n)
  )
    n++
  return 'scene-' + n
}
function createSheet(desk: Desk, source: Sheet, items: Tool[], notes: Notes, copy: boolean): Sheet {
  const info = nextInfo(desk)
  const scopes = new Map<string, string>()
  const scope = (name: string) => {
    const found = scopes.get(name)
    if (found) return found
    const value = freshScope(items, Number(info.id.slice('canvas-'.length)), [...scopes.values()])
    scopes.set(name, value)
    return value
  }
  if (!copy) {
    const id = newId({ ...desk.workspace, objects: items }, 'viewport')
    items.push({ kind: 'viewport', document: 'world', selectionScope: scope('scene'), id })
    return {
      ...info,
      layout: {
        kind: 'canvas',
        children: [{ position: [0, 0], size: [960, 640], content: { ref: id } }],
      },
    }
  }
  const page = structuredClone(subset(desk.workspace, source))
  const ids = new Map<string, string>()
  for (const t of page.objects) {
    const ext = desk.notes.tools.find((k) => k.id === t.id)
    const id = newId({ ...desk.workspace, objects: items }, ext?.kind ?? t.kind)
    if (ext) notes.tools.push({ ...structuredClone(ext), id })
    ids.set(t.id, id)
    t.id = id
    if (t.kind === 'viewport') t.selectionScope = scope(t.selectionScope)
    else if (t.target.kind === 'selection') t.target.scope = scope(t.target.scope)
    items.push(t)
  }
  const registry = registryFor(desk.notes)
  for (const item of notes.tools)
    if (page.objects.some((o) => o.id === item.id))
      remapView(registry.get(item.kind, item.version), item.properties, (id) => ids.get(id))
  remap(page.layout, ids)
  const origin = desk.notes.origins?.find((o) => o.sheet === source.id)
  if (origin)
    notes.origins?.push({
      ...origin,
      sheet: info.id,
      tools: origin.tools.map((t) => ({ ...t, id: ids.get(t.id)! })),
    })
  if (desk.notes.bindings) notes.bindings?.push(...remapWires(desk.notes.bindings, ids))
  for (const spot of desk.notes.bookmarks) {
    if ((spot.canvas ?? label(1).id) === source.id) notes.bookmarks.push({ ...spot, canvas: info.id })
  }
  for (const link of desk.notes.links) {
    const from = ids.get(link.from),
      to = ids.get(link.to)
    if (from && to) notes.links.push({ ...link, from, to })
  }
  return { ...info, layout: page.layout }
}
type Transfer = Extract<TabCommand, { kind: 'transfer' }>
function transfer(source: Desk, cmd: Transfer) {
  let tree = deckOf(source)
  const from = leaf(tree, pageFor(source, cmd.tool).id)
  const local = subset(source.workspace, from.sheet)
  const dest = cmd.to ? leaf(tree, cmd.to) : undefined
  const destination = dest ? subset(source.workspace, dest.sheet) : undefined
  if (
    dest?.sheet.id === from.sheet.id ||
    (!dest && cmd.dock) ||
    (cmd.pin && cmd.follow) ||
    (dest && cmd.title)
  )
    return invalid('다른 탭을 선택하고 이동할 위치와 연결을 확인하세요.')
  const notes = structuredClone(source.notes)
  const objects = [...source.workspace.objects]
  const index = objects.findIndex((t) => t.id === cmd.tool)
  const tool = structuredClone(objects[index])
  const extension = notes.tools.find((t) => t.id === cmd.tool)
  const spec = registryFor(source.notes).get(extension?.kind ?? tool.kind, extension?.version)
  const role = spec.id
  if (tool.kind === 'viewport') {
    if (cmd.pin || cmd.follow) return invalid('뷰포트의 고정 대상은 지정할 수 없습니다.')
    if (
      !cmd.copy &&
      local.objects.some(
        (t) =>
          t.kind === 'inspector' &&
          t.target.kind === 'selection' &&
          t.target.scope === tool.selectionScope,
      ) &&
      !local.objects.some(
        (t) => t.kind === 'viewport' && t.id !== cmd.tool && t.selectionScope === tool.selectionScope,
      )
    )
      reject(
        'canvas.provider',
        ['objects', cmd.tool, 'selectionScope'],
        '이 뷰포트의 선택을 추적하는 도구가 있습니다. 새 탭으로 복제하거나 먼저 추적을 해제하세요.',
      )
  } else {
    if (cmd.pin) tool.target = { kind: 'feature', id: cmd.pin }
    if (cmd.follow) tool.target = { kind: 'selection', scope: cmd.follow }
    const target = tool.target
    if (
      target.kind === 'selection' &&
      !destination?.objects.some((t) => t.kind === 'viewport' && t.selectionScope === target.scope)
    )
      reject(
        'canvas.binding',
        ['objects', cmd.tool, 'target'],
        '고정할 구조물이나 이동할 탭의 선택 범위를 지정하세요.',
      )
  }
  if (cmd.copy) {
    tool.id = newId(source.workspace, role)
    if (extension) notes.tools.push({ ...extension, id: tool.id })
    if (tool.kind === 'viewport') tool.selectionScope = freshScope(objects)
    objects.push(tool)
  } else {
    objects[index] = tool
    if (local.objects.length > 1)
      from.sheet.layout = changeWorkspace(local, [{ kind: 'close', id: tool.id }]).layout
    else if (dest) {
      tree = remove(tree, from)
      notes.bookmarks = notes.bookmarks.filter((b) => (b.canvas ?? label(1).id) !== from.sheet.id)
    } else {
      from.sheet.layout = { ref: tool.id }
      if (cmd.title) from.sheet.title = cmd.title
      return { desk: composeDesk(source.workspace, tree, objects, notes), focus: from.sheet.id }
    }
  }
  let focus: string
  if (dest && destination) {
    const layout = destination.layout
    let added: Workspace
    if ('kind' in layout && layout.kind === 'canvas') {
      const x = Math.max(...layout.children.map((t) => t.position[0] + t.size[0])) + 24
      added = changeWorkspace(destination, [{ kind: 'add', tool, position: [x, 0], size: spec.size }])
    } else {
      added = changeWorkspace(destination, [
        {
          kind: 'replace',
          objects: [...destination.objects, tool],
          layout: {
            kind: 'split',
            axis: 'horizontal',
            ratio: 0.62,
            children: [layout, { ref: tool.id }],
          },
        },
      ])
    }
    if (cmd.dock) added = changeWorkspace(added, [{ kind: 'dock', id: tool.id, ...cmd.dock }])
    dest.sheet.layout = added.layout
    dest.tabs.active = dest.tabs.children.indexOf(dest.sheet)
    focus = dest.sheet.id
  } else {
    const info = nextInfo(source)
    const page = { ...info, title: cmd.title ?? spec.title, layout: { ref: tool.id } }
    tree = placeTab(tree, page, from.sheet.id, 'after')
    focus = page.id
  }
  return { desk: composeDesk(source.workspace, tree, objects, notes), focus }
}

export function changeTabs(source: Desk, input: TabCommand) {
  const cmd = tabCommand.parse(input)
  if (cmd.kind === 'transfer') return transfer(source, cmd)
  let tree = deckOf(source)
  const from = leaf(tree, 'at' in cmd ? cmd.at : cmd.id)
  let focus = from.sheet.id
  let objects = [...source.workspace.objects]
  const notes = structuredClone(source.notes)
  switch (cmd.kind) {
    case 'open': {
      const spec = registryFor(source.notes).get(cmd.tool, cmd.version)
      const role = spec.id
      const id = cmd.as
      if (spec.base === 'viewport' && cmd.pin) return invalid('뷰포트에는 고정 대상이 없습니다.')
      if ((spec.presentation === 'inspector' || spec.adapter?.id === 'hierarchy') && !cmd.pin)
        reject('canvas.binding', ['pin'], '단독 탭에서 확인할 구조물 ID를 지정하세요.')
      objects.push(
        spec.base === 'viewport'
          ? { kind: 'viewport', document: 'world', id, selectionScope: freshScope(objects) }
          : {
              kind: 'inspector',
              document: 'world',
              id,
              target: { kind: 'feature', id: cmd.pin ?? 'unselected' },
            },
      )
      if (role !== spec.base) notes.tools.push({ id, kind: role, version: spec.version })
      const page = { ...nextInfo(source), title: cmd.title ?? spec.title, layout: { ref: id } }
      tree = placeTab(tree, page, cmd.at, cmd.side ?? 'after')
      focus = page.id
      break
    }
    case 'new': {
      const page = createSheet(source, from.sheet, objects, notes, cmd.copy === true)
      tree = placeTab(tree, page, cmd.at, cmd.side ?? 'after')
      focus = page.id
      break
    }
    case 'rename':
      from.sheet.title = cmd.title
      break
    case 'select':
      from.tabs.active = from.index
      break
    case 'move':
      if (cmd.id === cmd.to) return { desk: { workspace: source.workspace, notes: source.notes }, focus }
      tree = placeTab(remove(tree, from), from.sheet, cmd.to, cmd.side)
      break
    case 'close': {
      tree = remove(tree, from)
      const removed = new Set(refs(from.sheet.layout))
      objects = objects.filter((t) => !removed.has(t.id))
      if (notes.bindings)
        notes.bindings = notes.bindings.filter(
          (w) => !removed.has(w.from.tool) && !removed.has(w.to.tool),
        )
      notes.tools = notes.tools.filter((t) => !removed.has(t.id))
      notes.links = notes.links.filter((l) => !removed.has(l.from) && !removed.has(l.to))
      notes.bookmarks = notes.bookmarks.filter((b) => (b.canvas ?? label(1).id) !== cmd.id)
      focus = from.tabs.children[from.tabs.active]?.id ?? visibleSheets(tree)[0].id
      break
    }
    case 'ratio': {
      let target = tree
      for (const index of cmd.path) {
        if (target.kind !== 'split') return invalid('분할할 그룹을 찾을 수 없습니다.')
        target = target.children[index]
      }
      if (target.kind !== 'split') return invalid('그룹 분할이 없습니다.')
      target.ratio = cmd.ratio
      break
    }
    case 'join': {
      const children = allSheets(tree)
      tree = { kind: 'tabs', active: children.findIndex((t) => t.id === cmd.id), children }
      break
    }
  }
  return { desk: composeDesk(source.workspace, tree, objects, notes), focus }
}
