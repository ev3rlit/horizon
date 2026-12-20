import { Scene } from './scene'
import { Hud } from './hud'
import type { Editor } from '../model/editor'
import type { DocumentState } from '../model/edit'

export type Play = {
  id: string
  baseline: DocumentState
  scene: Scene
  hud: Hud
  loading: boolean
}

// Materialize only the visible players, remember their initial world even if
// an off-screen layout was opened. A displaced player survives a portal move.
export class Sessions {
  private bases = new Map<string, DocumentState>()
  private players = new Map<string, Play>()
  private previews = new Map<string, Hud>()
  private disposed = 0
  private released?: ReturnType<Scene['metrics']>
  private closing = new Set<Promise<void>>()
  constructor(
    private editor: Editor,
    private main: Scene,
  ) {}
  preview(id: string) {
    const previous = this.previews.get(id)
    if (previous) return previous
    const hud = new Hud(this.main, (error) => this.editor.report(error), this.editor.widget(id))
    this.previews.set(id, hud)
    return hud
  }
  player(id: string) {
    const previous = this.players.get(id)
    if (previous) return previous
    const scene = new Scene({
      update: () => {
        if (this.players.get(id)?.scene === scene) this.editor.notify()
      },
      error: (error) => {
        if (this.players.get(id)?.scene === scene) this.editor.report(error)
      },
      // A play click never changes an editor selection.
      select: () => {},
    })
    const baseline = this.bases.get(id) ?? this.editor.game
    const play: Play = {
      id,
      baseline,
      scene,
      hud: new Hud(scene, (error) => this.editor.report(error)),
      loading: false,
    }
    this.players.set(id, play)
    void this.restart(play, baseline)
    return play
  }
  async restart(play: Play, baseline = this.editor.game) {
    if (play.loading || this.players.get(play.id) !== play) return
    play.loading = true
    this.editor.notify()
    try {
      await play.scene.install(baseline.world, true)
      if (this.players.get(play.id) !== play) return
      play.baseline = baseline
      play.scene.views.get(play.id)?.reset()
    } catch (error) {
      if (this.players.get(play.id) === play) this.editor.report(error)
    } finally {
      play.loading = false
      if (this.players.get(play.id) === play) this.editor.notify()
    }
  }
  sync() {
    const kinds = new Map(this.editor.workspace.objects.map((t) => [t.id, this.editor.kind(t.id)]))
    for (const [id, kind] of kinds)
      if (kind === 'play' && !this.bases.has(id)) this.bases.set(id, this.editor.game)
    for (const id of this.bases.keys()) if (kinds.get(id) !== 'play') this.bases.delete(id)
    for (const id of this.players.keys()) if (kinds.get(id) !== 'play') this.close(id)
    for (const [id, hud] of this.previews)
      if (kinds.get(id) !== 'ui') {
        this.previews.delete(id)
        hud.dispose()
      }
  }
  private close(id: string) {
    const play = this.players.get(id)
    if (!play) return
    this.players.delete(id)
    play.hud.dispose()
    const done = play.scene
      .dispose()
      .then(() => {
        this.disposed++
        this.released = play.scene.metrics()
      })
      .catch((error) => this.editor.report(error))
      .finally(() => this.closing.delete(done))
    this.closing.add(done)
  }
  metrics() {
    return {
      disposed: this.disposed,
      released: this.released,
      previews: this.previews.size,
      live: [...this.players.values()].map((play) => ({
        id: play.id,
        revision: play.baseline.revision,
        commits: play.hud.commits,
        loading: play.loading,
        ...play.scene.metrics(),
      })),
    }
  }
  dispose() {
    for (const id of this.players.keys()) this.close(id)
    for (const hud of this.previews.values()) hud.dispose()
    this.previews.clear()
    this.bases.clear()
    return Promise.all(this.closing)
  }
}
