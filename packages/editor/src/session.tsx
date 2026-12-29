/**
 * Open a project file and mount the editor for it.
 * @module
 */
import type { MaterialGraphFile } from '@everlight/rendering/material'
import type { ProjectTools } from './panels/project'
import { panelMounts } from './host/panel-mount'
import { playClock } from './host/play-clock'
import type { Root } from 'react-dom/client'
import { asIssue, ok, err, type Result } from '../../engine/src/result'
import type { SourceFile } from './host/files'
import { projectDesk } from './model/imports'
import { decode } from './host/source'
import { defineWorld, type World } from '../../engine/src/world'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import { defineWorkspace } from './model/workspace'
import { emptyNotes, type Desk } from './model/package'
import { prepare as planCommands } from './model/commands'
import comparison from '../examples/two-canvases.commands.json' with { type: 'json' }
import { Editor } from './model/editor'
import { Scene } from './host/scene'
import { App } from './App'
import { Room } from './host/room'
import { Sessions } from './host/sessions'
import { Projects } from './host/projects'
import { changeTabs } from './model/canvases'
import { launchSheet } from './panels/sheets'
import { materialCanvas } from './panels/recipes'
import { starter } from './model/personal'
import { registerMaterialLibrary, type MaterialLibrary } from './material-library'
export { createMaterialLibrary, type MaterialLibrary } from './material-library'

import { presentation, type Presentation } from './host/presentation'
import { openWorld } from './model/project'

function viewDesk(path: string): Desk {
  return {
    workspace: defineWorkspace({
      version: 1,
      id: 'project-view',
      documents: { world: path },
      objects: [{ id: 'view', kind: 'viewport', document: 'world', selectionScope: 'scene' }],
      layout: { ref: 'view' },
    }),
    notes: emptyNotes(),
  }
}

type Project = Desk & {
  world: World
  original?: SourceFile
  display?: Presentation
  specimen?: MaterialGraphFile
}
export async function prepare(file?: File, specimen?: MaterialGraphFile): Promise<Result<Project>> {
  try {
    if (!file && new URLSearchParams(location.search).get('sample') === 'motion-deformation') {
      const { default: manifest } =
        await import('../../../examples/motion-deformation/everlight.project.json')
      const { default: text } =
        await import('../../../examples/motion-deformation/worlds/hall.world.yaml?raw')
      const { default: game } =
        await import('../../../examples/motion-deformation/game/hall.runtime.json?raw')
      const path = manifest.entrypoints.world
      const display = await presentation({ text: game, path: manifest.entrypoints.game })
      const doc = openWorld({ path, text })
      display?.validate(doc.world)
      return ok({ ...viewDesk(path), ...doc, display })
    }
    if (!file) {
      const desk = { workspace: defineWorkspace(initial), notes: emptyNotes() }
      const world = defineWorld(source)
      const sample = new URLSearchParams(location.search).get('sample')
      if (specimen || sample === 'materials' || sample === 'material-walk') {
        const opened = launchSheet(desk, 'canvas-1', materialCanvas, {}, world)
        if (sample === 'material-walk') {
          const walk = changeTabs(opened.desk, {
            kind: 'open',
            at: opened.sheet,
            tool: 'material-walk',
            as: 'material-walk-1',
          })
          return ok({ ...walk.desk, world })
        }
        return ok({ ...opened.desk, world, specimen })
      }
      // A fixed, local workspace recipe is resolved before any live session
      // exists. Never accept commands or document references from the URL.
      if (new URLSearchParams(location.search).get('sample') === 'two-canvases') {
        const result = planCommands(
          { ...desk, game: { id: 'world', revision: 0, world }, layoutRevision: 0 },
          comparison,
          { workspace: true, game: false },
        )
        if (!result.ok) return result
        return ok({ ...result.value.desk, world })
      }
      return ok({ ...desk, world })
    }
    const { data, source: original } = await decode(file, 'world')
    const world = defineWorld(data)
    return ok({
      workspace: projectDesk(initial, world, original.name),
      notes: emptyNotes(),
      world,
      original,
    })
  } catch (error) {
    return err(asIssue(error, 'validation', 'world.invalid'))
  }
}

function session(
  { workspace, notes, world, original, display }: Project,
  tools?: ProjectTools,
  materials?: MaterialLibrary,
) {
  const scene: Scene = new Scene({
    update: () => editor.notify(),
    error: (error) => editor.report(error),
    select: (id, feature) => {
      const view = editor.workspace.objects.find((t) => t.id === id)
      if (view?.kind === 'viewport') editor.select(view.selectionScope, feature)
    },
  })
  scene.presentation = display
  const editor: Editor = new Editor(
    workspace,
    world,
    (world, valid) => scene.install(world, false, valid),
    original,
    notes,
    tools,
  )
  if (materials) registerMaterialLibrary(editor, materials)
  const sessions = new Sessions(editor, scene)
  const stopPlayClock = playClock(editor, !!display)
  const room = new Room(editor)

  return {
    editor,
    room,
    scene,
    sessions,
    metrics: () => {
      // The window probe also exposes project tool subscriptions under its legacy key.
      const { subscriptions: sceneSubscriptions, ...sceneStats } = scene.metrics()
      return {
        ...sceneStats,
        sceneSubscriptions,
        plays: sessions.metrics(),
        panelSessions: panelMounts(editor).metrics(),
        share: room.metrics(),
        targets: Object.fromEntries(
          editor.workspace.objects
            .filter((t) => t.kind === 'inspector')
            .map((t) => [t.id, editor.target(t.id)]),
        ),
        workspace: editor.workspace,
        layoutRevision: editor.layoutRevision,
        revision: editor.game.revision,
        drafts: Object.fromEntries(editor.drafts),
        events: editor.events,
      }
    },
    dispose: () => {
      room.close()
      stopPlayClock()
      editor.instances.dispose()
      void sessions.dispose()
      void scene.dispose()
    },
  }
}

export function mount(
  root: Root,
  initialProject: Project,
  tools?: ProjectTools,
  toolsForProject?: (projectId: string, path: string) => ProjectTools | undefined,
  materials?: MaterialLibrary,
) {
  let current = session(initialProject, tools, materials)
  const specimen = initialProject.specimen
  if (specimen) {
    const target = current.editor
    void import('./material-desk').then(({ deskFor }) => {
      if (disposed || current.editor !== target) return
      const desk = deskFor(target)
      desk.spherePreview = true
      desk.load(specimen)
    })
  }
  let serial = 0
  const show = () =>
    root.render(<App key={serial} {...current} projects={projects} prepared={serial > 0} />)
  const projects: Projects = new Projects(
    current.editor,
    window.everlightProject,
    async ({ world, original }, path, restored, projectId, game) => {
      const display = await presentation(game)
      const desk =
        restored?.desk ?? (display && path ? viewDesk(path) : starter(world, original.name, path))
      const registered = projectId && path ? toolsForProject?.(projectId, path) : undefined
      const next = session({ ...desk, world, original, display }, registered, materials)
      if (restored) {
        Object.assign(next.editor.selections, restored.selections)
        next.editor.focusTab(restored.activeTab)
      }
      try {
        await next.scene.install(world, true)
      } catch (error) {
        next.dispose()
        throw error
      }
      return {
        editor: next.editor,
        dispose: next.dispose,
        publish() {
          const previous = current
          current = next
          serial++
          show()
          previous.dispose()
        },
      }
    },
  )
  let disposed = false
  if (projects.host) {
    const host = projects.host
    root.render(
      <div className="project-open">
        <span role="status">프로젝트 확인 중…</span>
      </div>,
    )
    void projects.restore().finally(() => {
      if (disposed) return
      if (!serial) show()
      void host.run({ kind: 'ready' }).catch((error) => projects.report(error))
    })
  } else show()
  if (new URLSearchParams(location.search).has('measure')) {
    Object.assign(window, {
      editorMetrics: () => ({
        ...current.metrics(),
        project: projects.folder?.manifest.id,
        documentId: projects.file?.documentId,
        path: projects.file?.path,
        activeTab: current.editor.activeTab.id,
        dirty: projects.dirty,
        saving: projects.saving,
        savedRevision: projects.savedRevision,
        layoutChanged: projects.layoutChanged,
        pending: projects.drafts,
        external: projects.external?.kind,
        recovery: projects.recovery?.code,
        explorer: projects.folder?.explorer,
        selections: { ...current.editor.selections },
        notes: current.editor.notes,
        subscriptions: current.editor.instances.size,
        playback: current.editor.playback.metrics(),
        diskHash: projects.file?.hash,
      }),
    })
  }
  return () => {
    disposed = true
    projects.dispose()
    current.dispose()
  }
}
