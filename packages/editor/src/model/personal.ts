import { z } from 'zod'
import type { World } from '../../../engine/src/world'
import initial from '../../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import type { Editor } from './editor'
import { forDocument, withPublished, type Collection } from '../panels/library'
import { sameData } from '../../../engine/src/declarations'
import { openPackage, emptyNotes, validateNotes, type Desk } from './package'
import { projectDesk } from './imports'
import type { ExplorerState } from './explorer'
import { deckOf, visibleSheets } from './canvases'
import type { FileEntry } from '../host/project-host'
import { registryFor } from './registry'
import { featurePort } from '../panels/definition'
import { reject } from './edit'

const token = z.string().min(1).max(256)
const state = z.strictObject({
  path: z.string().min(1).max(4096),
  layout: z.unknown(),
  activeTab: token,
  explorer: z.strictObject({
    width: z.int().min(205).max(450),
    hidden: z.boolean(),
    expanded: z.array(z.string().max(4096)).max(8192),
  }),
  selections: z.record(token, token),
})
export type Personal = z.infer<typeof state>
export type Restored = {
  desk: Desk
  activeTab: string
  selections: Record<string, string>
  explorer: ExplorerState
}
export function capture(
  editor: Editor,
  path: string,
  explorer: ExplorerState,
  library?: Collection,
): Personal {
  const layout = structuredClone(editor.exportLayout())
  if (library && 'notes' in layout) {
    const source = forDocument(library, path)
    for (const section of [
      'definitions',
      'boundPanels',
      'recipes',
      'mappings',
      'assignments',
    ] as const) {
      if (sameData(layout.notes[section] ?? [], source[section] ?? [])) delete layout.notes[section]
    }
  }
  return state.parse({
    path,
    explorer,
    activeTab: editor.activeTab.id,
    layout,
    selections: { ...editor.selections },
  })
}
export function resumeDesk(
  input: unknown,
  path: string,
  entries: FileEntry[],
  library?: Collection,
): Restored {
  const data = state.parse(input)
  const layout = data.layout
  const inventory = library && forDocument(library, path)
  // Only v3 profiles can have omitted bound declarations. A project upgrade
  // must not silently promote a damaged legacy envelope before validation.
  let saved = layout
  if (
    inventory &&
    layout &&
    typeof layout === 'object' &&
    'version' in layout &&
    (layout.version === 2 || layout.version === 3) &&
    'notes' in layout &&
    layout.notes &&
    typeof layout.notes === 'object'
  ) {
    const inherited = { ...inventory }
    if (layout.version === 2) delete inherited.boundPanels
    saved = { ...layout, notes: { ...inherited, ...layout.notes } }
  }
  const desk = openPackage(saved)
  if (inventory) desk.notes = validateNotes(desk.workspace, withPublished(desk.notes, inventory))
  const { documents, objects } = desk.workspace
  if (data.path !== path || documents.world !== path || Object.keys(documents).length !== 1)
    reject('profile.document', ['layout', 'documents'], '개인 배치의 문서가 다릅니다.')
  if (!visibleSheets(deckOf(desk)).some((s) => s.id === data.activeTab))
    reject('profile.tab', ['activeTab'], '기억한 탭을 찾을 수 없습니다.')
  const scopes = new Set(
    objects.flatMap((o) => (o.kind === 'viewport' ? [o.document + '/' + o.selectionScope] : [])),
  )
  const selections = Object.fromEntries(Object.entries(data.selections).filter(([s]) => scopes.has(s)))
  const folders = new Set(['', ...entries.filter((e) => e.kind === 'folder').map((e) => e.path)])
  const expanded = [...new Set(data.explorer.expanded.filter((key) => folders.has(key)))]
  return { desk, activeTab: data.activeTab, selections, explorer: { ...data.explorer, expanded } }
}
export function missingPins({ workspace, notes }: Desk, world: World) {
  const features = new Set(world.architecture.features.map((f) => f.id))
  const kinds = new Map(notes.tools.map((t) => [t.id, t]))
  const registry = registryFor(notes)
  return [
    ...new Set(
      workspace.objects.flatMap((o) => {
        const t = kinds.get(o.id)
        if (
          !featurePort(registry.get(t?.kind ?? o.kind, t?.version)) ||
          o.kind !== 'inspector' ||
          o.target.kind !== 'feature'
        )
          return []
        return features.has(o.target.id) ? [] : [o.target.id]
      }),
    ),
  ]
}
export function starter(world: World, file: string, path?: string): Desk {
  const workspace = projectDesk(initial, world, file.split('/').at(-1)!)
  if (path) workspace.documents.world = path
  for (const slot of workspace.objects) {
    const source = initial.objects.find((o) => o.id === slot.id)?.target
    if (slot.kind === 'inspector' && source?.id)
      slot.target = world.architecture.features.some((f) => f.id === source.id)
        ? { kind: 'feature', id: source.id }
        : { kind: 'selection', scope: 'scene' }
  }
  return { workspace, notes: emptyNotes() }
}
