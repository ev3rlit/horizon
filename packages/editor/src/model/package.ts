import { z } from 'zod'
import { checkTree } from '../../../../src/engine/declarations'
import {
  changeWorkspace,
  type Pair,
  defineWorkspace,
  type Workspace,
  type WorkspaceChange,
} from './workspace'
import { createTool, type Kind, catalog, registered, type Presentation } from './registry'
import { tabInfo, validateTabs, inSheet } from './canvases'
import { minScale } from './spatial'
import { reject } from './edit'

const label = z.string().trim().min(1).max(96)
const bookmark = z.strictObject({
  name: label,
  canvas: tabInfo.shape.id.optional(),
  x: z.number(),
  y: z.number(),
  scale: z.number().min(minScale).max(3),
  scaleY: z.number().positive().max(9).optional(),
})
const explanation = z.strictObject({ from: label, to: label, label })
const notes = z.strictObject({
  tabs: z.array(tabInfo).min(1).max(256).optional(),
  tools: z
    .array(z.strictObject({ id: label, kind: label, version: z.int() }))
    .max(256)
    .default([]),
  bookmarks: z.array(bookmark).max(128),
  links: z.array(explanation).max(512),
})
const manifest = z.strictObject({
  kind: z.literal('everlight.editor'),
  version: z.literal(1),
  workspace: z.unknown(),
  notes,
})
export type Notes = z.infer<typeof notes>
export type Desk = { workspace: Workspace; notes: Notes }
export const annotation = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('bookmark'), spot: bookmark }),
  z.strictObject({ kind: z.literal('forget'), name: label, canvas: tabInfo.shape.id.optional() }),
  explanation.extend({ kind: z.literal('explain') }),
  z.strictObject({ kind: z.literal('unlink'), from: label, to: label }),
])
export type Annotation = z.infer<typeof annotation>
export const emptyNotes = (): Notes => ({ bookmarks: [], links: [], tools: [] })
export function validateNotes(workspace: Workspace, data: unknown): Notes {
  const result = notes.parse(data)
  validateTabs({ workspace, notes: result })
  const ids = new Set(workspace.objects.map((o) => o.id))
  const seen = new Set<string>()
  for (const [i, t] of result.tools.entries()) {
    const path = ['notes', 'tools', i]
    const kind = registered(t.kind, [...path, 'kind'])
    if (t.version !== 1)
      reject('package.version', [...path, 'version'], '지원하지 않는 도구 버전입니다.')
    const slot = workspace.objects.find((o) => o.id === t.id)
    if (seen.has(t.id) || !slot || slot.kind !== catalog[kind].base)
      reject('package.slot', [...path, 'id'], '도구의 기반 종류 또는 ID가 올바르지 않습니다.')
    seen.add(t.id)
  }
  const names = new Set<string>()
  result.bookmarks.forEach(({ name, canvas = 'canvas-1' }, i) => {
    const key = canvas + '/' + name
    if (names.has(key))
      reject('bookmark.duplicate', ['notes', 'bookmarks', i], '이미 있는 북마크 이름입니다.')
    names.add(key)
  })
  const pairs = new Set<string>()
  result.links.forEach(({ from, to }, i) => {
    if (!ids.has(from) || !ids.has(to) || from === to || pairs.has(from + '/' + to))
      reject('link.invalid', ['notes', 'links', i], '서로 다른 두 도구를 한 번만 연결하세요.')
    pairs.add(from + '/' + to)
  })
  return result
}

export function annotate(desk: Desk, command: Annotation): Notes {
  const { bookmarks, links } = desk.notes
  const change = annotation.parse(command)
  if (change.kind === 'bookmark') return { ...desk.notes, bookmarks: [...bookmarks, change.spot] }
  if (change.kind === 'forget')
    return {
      ...desk.notes,
      bookmarks: bookmarks.filter(
        (b) => b.name !== change.name || (b.canvas ?? 'canvas-1') !== (change.canvas ?? 'canvas-1'),
      ),
    }
  const rest = links.filter((l) => l.from !== change.from || l.to !== change.to)
  if (change.kind === 'explain') rest.push({ from: change.from, to: change.to, label: change.label })
  return { ...desk.notes, links: rest }
}
export function retainNotes(
  source: Notes,
  workspace: Workspace,
  changes: readonly WorkspaceChange[],
): Notes {
  const ids = new Set(workspace.objects.map((t) => t.id))
  const tools = [...source.tools]
  for (const change of changes) {
    if (change.kind === 'duplicate') {
      const old = tools.find((t) => t.id === change.id)
      if (old) tools.push({ ...old, id: change.as })
    }
    if (change.kind === 'close') {
      const index = tools.findIndex((t) => t.id === change.id)
      if (index !== -1) tools.splice(index, 1)
    }
  }
  return {
    ...source,
    tools: tools.filter((t) => ids.has(t.id)),
    links: source.links.filter((l) => ids.has(l.from) && ids.has(l.to)),
  }
}
export function openPackage(input: unknown): Desk {
  checkTree(input)
  if (input && typeof input === 'object' && 'kind' in input) {
    const { workspace, notes } = manifest.parse(input)
    const validated = defineWorkspace(workspace)
    return { workspace: validated, notes: validateNotes(validated, notes) }
  }
  return { workspace: defineWorkspace(input), notes: emptyNotes() }
}
export function withTool(source: Notes, tool: Presentation): Notes {
  if (tool.kind === 'viewport' || tool.kind === 'inspector') return source
  return { ...source, tools: [...source.tools, tool] }
}
export function savePackage({ workspace, notes }: Desk) {
  if (!notes.tabs && !notes.tools.length && !notes.bookmarks.length && !notes.links.length)
    return workspace
  return { kind: 'everlight.editor' as const, version: 1 as const, workspace, notes }
}

export function editSheet(desk: Desk, canvas: string, changes: readonly WorkspaceChange[]) {
  const scoped = inSheet(desk, canvas, (ws) => changeWorkspace(ws, changes))
  return { ...scoped, notes: retainNotes(scoped.notes, scoped.workspace, changes) }
}
export function addInSheet(desk: Desk, canvas: string, kind: Kind, id: string, position?: Pair) {
  const scoped = inSheet(desk, canvas, (ws) => createTool(ws, kind, position, id).workspace)
  return { ...scoped, notes: withTool(scoped.notes, { id, kind, version: 1 }) }
}
