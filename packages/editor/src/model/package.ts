import { z } from 'zod'
import { checkTree, freeze } from '../../../engine/src/declarations'
import {
  changeWorkspace,
  type Pair,
  defineWorkspace,
  type Workspace,
  type WorkspaceChange,
} from './workspace'
import { createTool, type Kind, catalog, registryFor, remapView, type Presentation } from './registry'
import { assignmentSchema, boundList, validateConnections } from '../panels/library'
import { wireSchema, validateWires } from '../panels/bindings'
import {
  featurePort,
  mappingSchema,
  panelSchema,
  values,
  validateProperties,
} from '../panels/definition'
import { CanvasLibrary, recipeSchema, originSchema } from '../panels/recipes'
import { freshScope, pageFor, scopeOf, tabInfo, validateTabs, inSheet } from './canvases'
import { minScale } from './spatial'
import { reject } from './edit'
import { migrateMaterialPanels } from './material-migration'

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
const v1Notes = z.strictObject({
  tabs: z.array(tabInfo).min(1).max(256).optional(),
  tools: z
    .array(z.strictObject({ id: label, kind: label, version: z.int() }))
    .max(256)
    .default([]),
  bookmarks: z.array(bookmark).max(128),
  links: z.array(explanation).max(512),
})
const notes = v1Notes.extend({
  materials: z
    .array(
      z.strictObject({
        path: z.string().trim().min(1).max(160),
        data: z.string().max(8_388_608),
        thumbnail: z.string().max(32768).optional(),
      }),
    )
    .max(256)
    .optional(),
  assignments: z.array(assignmentSchema).max(128).optional(),
  mappings: z.array(mappingSchema).max(256).optional(),
  recipes: z.array(recipeSchema).max(128).optional(),
  origins: z.array(originSchema).max(256).optional(),
  bindings: z.array(wireSchema).max(512).optional(),
  boundPanels: boundList.optional(),
  definitions: z.array(panelSchema).max(256).optional(),
  tools: z
    .array(
      z.strictObject({
        id: label,
        kind: label,
        version: z.int().positive(),
        properties: values.optional(),
      }),
    )
    .max(256)
    .default([]),
})
const manifest = z.strictObject({
  kind: z.literal('everlight.editor'),
  version: z.union([z.literal(1), z.literal(2), z.literal(3)]),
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
  if (result.definitions) freeze(result.definitions)
  if (result.boundPanels) Object.freeze(result.boundPanels)
  const registry = registryFor(result)
  if (result.recipes || result.origins || result.assignments || result.mappings) {
    const library = new CanvasLibrary(result.recipes, registry)
    validateConnections(result, library, registry)
    const placed = new Set<string>()
    for (const [i, origin] of (result.origins ?? []).entries()) {
      const plan = library.get(origin.recipe)
      const sheet = scopeOf({ workspace, notes: result }, origin.sheet)
      const mapped = new Set<string>(),
        ids = new Set<string>()
      if (placed.has(origin.sheet)) reject('canvas.origin', ['origins', i], '캔버스 출처가 중복됩니다.')
      placed.add(origin.sheet)
      for (const m of origin.tools) {
        if (
          !plan.members.some((t) => t.id === m.local) ||
          !sheet.objects.some((t) => t.id === m.id) ||
          mapped.has(m.local) ||
          ids.has(m.id)
        )
          reject('canvas.origin', ['origins', i, m.id], '출처의 로컬 도구 이름을 확인하세요.')
        mapped.add(m.local)
        ids.add(m.id)
      }
    }
    if (result.recipes) freeze(result.recipes)
  }
  const ids = new Set(workspace.objects.map((o) => o.id))
  const seen = new Set<string>()
  for (const [i, t] of result.tools.entries()) {
    const path = ['notes', 'tools', i]
    const def = registry.get(t.kind, t.version, path)
    if (t.properties) validateProperties(def, t.properties, path)
    const slot = workspace.objects.find((o) => o.id === t.id)
    if (seen.has(t.id) || !slot || slot.kind !== def.base)
      reject('package.slot', [...path, 'id'], '도구의 기반 종류 또는 ID가 올바르지 않습니다.')
    seen.add(t.id)
    remapView(def, t.properties, (view) => {
      const desk = { workspace, notes: result }
      const target = scopeOf(desk, pageFor(desk, t.id).id).objects.find((o) => o.id === view)
      const source = result.tools.find((o) => o.id === view)
      if (
        target?.kind === 'viewport' &&
        registry.get(source?.kind ?? target.kind, source?.version).adapter?.id === 'viewport'
      )
        return view
    })
  }
  if (result.bindings)
    validateWires(result.bindings, (id) => {
      const slot = workspace.objects.find((t) => t.id === id)
      const tool = result.tools.find((t) => t.id === id)
      if (slot) return registry.get(tool?.kind ?? slot.kind, tool?.version)
    })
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
  const pinned = new Set(changes.flatMap((c) => (c.kind === 'target' ? [c.id] : [])))
  const replacesPin = (w: NonNullable<Notes['bindings']>[number]) => {
    if (!pinned.has(w.to.tool)) return false
    const t = tools.find((t) => t.id === w.to.tool)
    return w.to.port === featurePort(registryFor(source).get(t?.kind ?? 'inspector', t?.version))
  }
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
    ...(source.bindings && {
      bindings: source.bindings.filter(
        (w) => ids.has(w.from.tool) && ids.has(w.to.tool) && !replacesPin(w),
      ),
    }),
    tools: tools.filter((t) => ids.has(t.id)),
    links: source.links.filter((l) => ids.has(l.from) && ids.has(l.to)),
  }
}
// v3 preserves either an empty canvas (workspace v2), bound declarations, or both.
function needsV3(workspace: Workspace, notes: Notes) {
  return workspace.version === 2 || !!notes.boundPanels?.length
}
export function openPackage(input: unknown): Desk {
  checkTree(input)
  if (input && typeof input === 'object' && 'kind' in input) {
    const { workspace, notes, version } = manifest.parse(input)
    const validated = defineWorkspace(workspace)
    if (validated.version === 2 && version < 3)
      reject('package.loss', ['version'], '빈 캔버스를 저장하려면 편집기 배치 v3가 필요합니다.')
    if ((version === 3) !== needsV3(validated, notes))
      reject('package.version', ['version'], '배치 내용과 파일 버전이 다릅니다.')
    if (version === 1) v1Notes.parse(notes)
    if (version === 2) migrateMaterialPanels(validated, notes)
    const result = { workspace: validated, notes: validateNotes(validated, notes) }
    if (version === 1) saveV1(result)
    return result
  }
  const workspace = defineWorkspace(input)
  const notes = emptyNotes()
  if (workspace.version === 2) validateTabs({ workspace, notes })
  return { workspace, notes }
}
export function withTool(source: Notes, tool: Presentation): Notes {
  if ((tool.kind === 'viewport' || tool.kind === 'inspector') && !tool.properties) return source
  return { ...source, tools: [...source.tools, tool] }
}
export function additions(notes: Notes) {
  const fields: string[] = []
  if (notes.materials) fields.push('materials')
  if (notes.origins) fields.push('origins')
  if (notes.assignments) fields.push('assignments')
  if (notes.mappings) fields.push('mappings')
  if (notes.recipes) fields.push('recipes')
  if (notes.bindings) fields.push('bindings')
  if (notes.definitions) fields.push('definitions')
  if (notes.boundPanels) fields.push('boundPanels')
  for (const t of notes.tools) {
    if (!Object.hasOwn(catalog, t.kind) || t.version !== 1) fields.push('tools.' + t.id)
    if (t.properties) fields.push('properties.' + t.id)
  }
  return fields
}
export function savePackage({ workspace, notes }: Desk) {
  if (needsV3(workspace, notes))
    return { kind: 'everlight.editor' as const, version: 3 as const, workspace, notes }
  if (additions(notes).length)
    return { kind: 'everlight.editor' as const, version: 2 as const, workspace, notes }
  return saveV1({ workspace, notes })
}
export function saveWorkspaceV1(desk: Desk) {
  const output = saveV1(desk)
  if ('kind' in output) {
    const fields = Object.entries(desk.notes)
      .filter(([, v]) => v?.length)
      .map(([k]) => k)
    reject(
      'package.loss',
      ['notes'],
      'Workspace v1에 저장할 수 없는 정보가 있습니다. ' + fields.join(', '),
    )
  }
  return output
}
export function saveV1({ workspace, notes }: Desk) {
  if (workspace.version === 2) reject('package.loss', ['layout'], '빈 캔버스는 v1에 저장할 수 없습니다.')
  const extra = additions(notes)
  if (extra.length)
    reject('package.loss', ['notes'], 'v1에 저장할 수 없는 정보가 있습니다. ' + extra.join(', '))
  if (!notes.tabs && !notes.tools.length && !notes.bookmarks.length && !notes.links.length)
    return workspace
  return { kind: 'everlight.editor' as const, version: 1 as const, workspace, notes }
}

export function editSheet(desk: Desk, canvas: string, changes: readonly WorkspaceChange[]) {
  const scoped = inSheet(desk, canvas, (ws) => changeWorkspace(ws, changes))
  return { ...scoped, notes: retainNotes(scoped.notes, scoped.workspace, changes) }
}
export function addInSheet(
  desk: Desk,
  canvas: string,
  kind: Kind,
  id: string,
  position?: Pair,
  version?: number,
  path: readonly number[] = [],
) {
  const registry = registryFor(desk.notes)
  const def = registry.get(kind, version)
  const independent = new Set(
    desk.notes.tools
      .filter((t) => registry.get(t.kind, t.version).adapter?.id === 'play')
      .map((t) => t.id),
  )
  // Newly added viewports follow their own sheet's primary camera. A
  // first camera cannot adopt the selection of another sheet's camera.
  const firstScope =
    def.base === 'viewport' &&
    desk.workspace.objects.some((t) => t.kind === 'viewport' && t.selectionScope === 'scene')
      ? freshScope(desk.workspace.objects)
      : undefined
  const scoped = inSheet(
    desk,
    canvas,
    (ws) => createTool(ws, def, position, id, { path, firstScope, independent }).workspace,
  )
  return { ...scoped, notes: withTool(scoped.notes, { id, kind, version: def.version }) }
}
