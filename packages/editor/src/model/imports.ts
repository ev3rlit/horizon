import { z } from 'zod'
import type { World } from '../../../engine/src/world'
import { attempt } from '../../../engine/src/result'
import { reject } from './edit'
import { openPackage, validateNotes, type Desk } from './package'
import { defineWorkspace, layoutVersion, type Layout, type Workspace, type Canvas } from './workspace'
import { allSheets, deckOf, composeDesk } from './canvases'
import { registryFor, remapView } from './registry'
import { withPublished } from '../panels/library'
import { featurePort } from '../panels/definition'
import { canvasBounds } from './spatial'
import type { State } from './commands'

// Local File.name is a label, never a URL to read. Only the host opens files.
export function projectDesk(reference: unknown, world: World, name: string): Workspace {
  if (!name || name === '.' || name === '..' || /[\\/\u0000-\u001f]/.test(name))
    reject('project.file', ['documents', 'world'], '월드 파일 이름을 확인하세요.')
  const workspace = defineWorkspace(reference)
  workspace.documents = { world: 'worlds/' + name }
  workspace.id = 'local-workspace'
  const first = world.architecture.features[0]?.id
  for (const slot of workspace.objects)
    if (slot.kind === 'inspector' && slot.target.kind === 'feature') {
      slot.target = first ? { kind: 'feature', id: first } : { kind: 'selection', scope: 'scene' }
    }
  return defineWorkspace(workspace)
}

const options = z.strictObject({
  mode: z.enum(['merge', 'replace']),
  prefix: z
    .string()
    .trim()
    .max(48)
    .regex(/^(?:[a-z][a-z0-9-]*)?$/),
  pins: z.record(z.string(), z.string()),
})
export type ImportOptions = z.output<typeof options>
function singleWorld(desk: Desk) {
  const { documents } = desk.workspace
  if (!documents.world || Object.keys(documents).length !== 1)
    reject('package.document', ['documents'], '이 버전은 world 문서 한 개를 연결합니다.')
}
// A CLI inspector slot may host a document-level tool. Its placeholder
// feature is not a request to bind that tool to a game object.
function subject(notes: Desk['notes'], id: string) {
  const t = notes.tools.find((tool) => tool.id === id)
  return !!featurePort(registryFor(notes).get(t?.kind ?? 'inspector', t?.version))
}
export function worldFilename(reference: string) {
  const file = reference.split(/[\\/]/).at(-1) ?? ''
  const stem = file.replace(/\.(?:json|ya?ml)$/i, '')
  return (stem || 'world') + '.json'
}
export function inspectImport(target: State, data: unknown) {
  return attempt(
    () => {
      const desk = openPackage(data)
      singleWorld(desk)
      const present = new Set(target.workspace.objects.map((t) => t.id))
      const names = new Set(target.game.world.architecture.features.map((f) => f.id))
      const missing = new Set<string>(),
        collisions: string[] = []
      for (const tool of desk.workspace.objects) {
        if (present.has(tool.id)) collisions.push(tool.id)
        if (
          tool.kind === 'inspector' &&
          tool.target.kind === 'feature' &&
          subject(desk.notes, tool.id) &&
          !names.has(tool.target.id)
        )
          missing.add(tool.target.id)
      }
      return {
        document: desk.workspace.documents.world,
        collisions,
        missing: [...missing],
        count: desk.workspace.objects.length,
      }
    },
    'validation',
    'package.invalid',
  )
}
function renameLayout(layout: Layout, id: (name: string) => string) {
  if ('ref' in layout) {
    layout.ref = id(layout.ref)
    return
  }
  if (layout.kind === 'canvas') for (const item of layout.children) renameLayout(item.content, id)
  else for (const item of layout.children) renameLayout(item, id)
}
function plane(layout: Layout): Canvas {
  return 'kind' in layout && layout.kind === 'canvas'
    ? layout
    : { kind: 'canvas', children: [{ content: layout, position: [0, 0], size: [1220, 720] }] }
}
export function importPlan(target: State, data: unknown, settings: ImportOptions) {
  return attempt(
    (): Desk => {
      const { mode, prefix, pins } = options.parse(settings)
      const { workspace, notes } = openPackage(data)
      singleWorld({ workspace, notes })
      const merge = mode === 'merge'
      if (
        merge &&
        (target.notes.definitions ||
          notes.definitions ||
          notes.bindings ||
          target.notes.bindings ||
          target.notes.recipes ||
          target.notes.origins ||
          notes.recipes ||
          notes.origins)
      )
        reject(
          'package.merge',
          ['notes', 'definitions'],
          '사용자 정의가 있습니다. 원본을 유지하려면 패널 가져오기로 먼저 검토하세요.',
        )
      const names = new Set(target.game.world.architecture.features.map((t) => t.id))
      const existing = new Set(merge ? target.workspace.objects.map((t) => t.id) : [])
      const scopes = new Set(
        merge
          ? target.workspace.objects.flatMap((t) => (t.kind === 'viewport' ? [t.selectionScope] : []))
          : [],
      )
      const rename = (name: string) => (prefix ? prefix + '-' + name : name)
      // Bind pins to IDs explicitly, even when changing document. There is no
      // fallback to current selection on the destination project.
      for (const [i, tool] of workspace.objects.entries()) {
        const bind = subject(notes, tool.id)
        tool.id = rename(tool.id)
        if (existing.has(tool.id))
          reject(
            'package.collision',
            ['objects', i, 'id'],
            '도구 이름이 겹칩니다. 다른 접두어를 사용하세요. ' + tool.id,
          )
        if (tool.kind === 'viewport') {
          tool.selectionScope = rename(tool.selectionScope)
          if (scopes.has(tool.selectionScope))
            reject(
              'package.scope',
              ['objects', i, 'selectionScope'],
              '선택 범위가 겹칩니다. 다른 접두어를 사용하세요.',
            )
        } else if (tool.target.kind === 'selection') tool.target.scope = rename(tool.target.scope)
        else if (bind) {
          const pin = tool.target.id
          const id = Object.hasOwn(pins, pin) ? pins[pin] : pin
          if (!names.has(id))
            reject(
              'package.pin',
              ['objects', i, 'target', 'id'],
              pin + '의 고정 대상을 다시 지정하세요.',
            )
          tool.target.id = id
        }
      }
      renameLayout(workspace.layout, rename)
      const registry = registryFor(notes)
      for (const tool of notes.tools) {
        remapView(registry.get(tool.kind, tool.version), tool.properties, rename)
        tool.id = rename(tool.id)
      }
      for (const w of notes.bindings ?? []) {
        w.from.tool = rename(w.from.tool)
        w.to.tool = rename(w.to.tool)
      }
      for (const origin of notes.origins ?? []) for (const t of origin.tools) t.id = rename(t.id)
      for (const link of notes.links) {
        link.from = rename(link.from)
        link.to = rename(link.to)
      }
      if (merge) {
        if (target.notes.boundPanels)
          notes.boundPanels = withPublished(notes, { boundPanels: target.notes.boundPanels }).boundPanels
        const localTree = deckOf(target),
          imported = deckOf({ workspace, notes })
        const localPages = allSheets(localTree),
          pages = allSheets(imported)
        if (target.notes.tabs || notes.tabs || localPages.length > 1 || pages.length > 1) {
          // A grouped workspace keeps its own canvas coordinate systems. Only
          // references to the imported pages need to change, never camera poses.
          const taken = new Set(localPages.map((s) => s.id))
          const ids = new Map<string, string>()
          let n = 1
          for (const page of pages) {
            let id = rename(page.id)
            if (id.length > 64 || taken.has(id)) {
              while (taken.has('canvas-' + n)) n++
              id = 'canvas-' + n++
            }
            taken.add(id)
            ids.set(page.id, id)
            page.id = id
            if (prefix) page.title = (prefix + ' · ' + page.title).slice(0, 64).trim()
          }
          for (const spot of notes.bookmarks) spot.canvas = ids.get(spot.canvas ?? 'canvas-1')
          const next = composeDesk(
            target.workspace,
            { kind: 'split', axis: 'horizontal', ratio: 0.5, children: [localTree, imported] },
            [...target.workspace.objects, ...workspace.objects],
            {
              ...(notes.boundPanels && { boundPanels: notes.boundPanels }),
              bookmarks: [...target.notes.bookmarks, ...notes.bookmarks],
              tools: [...target.notes.tools, ...notes.tools],
              links: [...target.notes.links, ...notes.links],
            },
          )
          return { ...next, notes: validateNotes(next.workspace, next.notes) }
        }
        // Keep the imported tile positions relative to one another. Translate
        // each bookmark by the inverse camera transform to retain its framing.
        const local = plane(target.workspace.layout),
          foreign = plane(workspace.layout)
        const a = canvasBounds(local),
          b = canvasBounds(foreign)
        const translate = local.children.length && foreign.children.length
        const dx = translate ? a.left + a.width + 80 - b.left : 0,
          dy = translate ? a.top - b.top : 0
        for (const tile of foreign.children) {
          tile.position[0] += dx
          tile.position[1] += dy
        }
        for (const spot of notes.bookmarks) {
          if (prefix) spot.name = prefix + ' · ' + spot.name
          spot.x -= dx * spot.scale
          spot.y -= dy * (spot.scaleY ?? spot.scale)
        }
        notes.bookmarks.unshift(...target.notes.bookmarks)
        notes.links.unshift(...target.notes.links)
        notes.tools.unshift(...target.notes.tools)
        workspace.layout = { kind: 'canvas', children: [...local.children, ...foreign.children] }
        workspace.objects.unshift(...target.workspace.objects)
        workspace.version = layoutVersion(workspace.layout)
      }
      const next = defineWorkspace({
        ...workspace,
        id: target.workspace.id,
        documents: target.workspace.documents,
      })
      return { workspace: next, notes: validateNotes(next, notes) }
    },
    'validation',
    'package.invalid',
  )
}
