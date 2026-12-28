import type { Editor } from '../model/editor'
import type { Scene } from './scene'
import type { Sessions } from './sessions'
import type { BoundPanel, Read } from '../panels'
import { editorSource } from './bound'
import { PanelSession } from './panel-session'
import { noAccess, ownerAccess, type PanelAccess } from './panel-source'

/** Scope the right to change policy to the editor owner, never the tool's package. */
class Mounts {
  readonly sessions = new Map<string, PanelSession>()
  readonly locks = new Set<string>()
  private epoch = 0
  access = ownerAccess
  constructor(private editor: Editor) {}
  restrict(next: PanelAccess) {
    const epoch = ++this.epoch
    const current = [...this.sessions.values()]
    this.access = noAccess
    for (const session of current) session.suspend()
    this.access = next
    const errors: unknown[] = []
    for (const session of current) {
      // A listener may close a panel or trigger another policy change.
      if (this.epoch !== epoch) return
      try {
        session.changeAccess(next)
      } catch (error) {
        // Keep failed views blank until a later policy can reconnect them.
        errors.push(error)
      }
    }
    for (const error of errors) this.editor.report(error)
    this.editor.notify()
  }
  canRead(panel: BoundPanel, op: Read['op']) {
    return Object.values(panel.plan.reads).some((r) => r.op === op && this.access.read(r))
  }
  get(id: string, panel: BoundPanel, scene: Scene, players: Sessions) {
    const editor = this.editor
    const old = this.sessions.get(id)
    if (old && old.panel.id === panel.id && old.panel.version === panel.version) return old
    if (old) editor.instances.release(id)
    const source = editorSource(editor, scene, players, id, panel.plan)
    const host = new PanelSession(panel, source, this.access, this.locks)
    this.sessions.set(id, host)
    const unsubscribe = editor.subscribe(() => {
      try {
        host.sync()
      } catch (error) {
        // A faulty observation must not leave a stale active control behind.
        unsubscribe()
        host.dispose()
        editor.report(error)
      }
    })
    editor.instances.own(id, () => {
      unsubscribe()
      this.sessions.delete(id)
      host.dispose()
    })
    return host
  }
  metrics() {
    return Object.fromEntries([...this.sessions].map(([id, s]) => [id, s.inspect()]))
  }
}
const mounts = new WeakMap<Editor, Mounts>()
export function panelMounts(editor: Editor) {
  let mountsForEditor = mounts.get(editor)
  if (!mountsForEditor) mounts.set(editor, (mountsForEditor = new Mounts(editor)))
  return mountsForEditor
}
