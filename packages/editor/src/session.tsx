import type { Root } from 'react-dom/client'
import { asIssue, ok, err, type Result } from '../../../src/engine/result'
import type { SourceFile } from '../../../src/host/platform'
import { projectDesk } from './model/imports'
import { decode } from './host/source'
import { defineWorld, type World } from '../../../src/engine/world'
import source from '../../../worlds/01-boreal.json' with { type: 'json' }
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

type Project = Desk & { world: World; original?: SourceFile }
export async function prepare(file?: File): Promise<Result<Project>> {
  try {
    if (!file) {
      const desk = { workspace: defineWorkspace(initial), notes: emptyNotes() }
      const world = defineWorld(source)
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
    const { data, source: original } = await decode(file)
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

export function mount(root: Root, { workspace, notes, world, original }: Project) {
  const scene: Scene = new Scene({
    update: () => editor.notify(),
    error: (error) => editor.report(error),
    select: (id, feature) => {
      const view = editor.workspace.objects.find((t) => t.id === id)
      if (view?.kind === 'viewport') editor.select(view.selectionScope, feature)
    },
  })
  const editor: Editor = new Editor(workspace, world, (world) => scene.install(world), original, notes)
  const sessions = new Sessions(editor, scene)
  const room = new Room(editor)

  root.render(<App room={room} editor={editor} scene={scene} sessions={sessions} />)
  if (new URLSearchParams(location.search).has('measure')) {
    Object.assign(window, {
      editorMetrics: () => ({
        ...scene.metrics(),
        plays: sessions.metrics(),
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
      }),
    })
  }
  return () => {
    room.close()
    void sessions.dispose()
    void scene.dispose()
  }
}
