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
  private releases = new Map<string, () => void>()
  private disposed = 0
  private released?: ReturnType<Scene['metrics']>
  private closing = new Set<Promise<void>>()
  constructor(
    private editor: Editor,
    private main: Scene,
  ) {}
  // The editor releases an instance when a slot closes or its panel changes,
  // even if the replacement uses the same host renderer and canvas object ID.
  private own(id: string) {
    if (this.releases.has(id)) return
    const release = this.editor.instances.own(id, () => {
      this.releases.delete(id)
      this.bases.delete(id)
      this.close(id)
      this.previews.get(id)?.dispose()
      this.previews.delete(id)
    })
    this.releases.set(id, release)
  }
  preview(id: string) {
    const previous = this.previews.get(id)
    if (previous) return previous
    const hud = new Hud(this.main, (error) => this.editor.report(error), this.editor.widget(id))
    this.own(id)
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
    this.own(id)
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
    for (const { id } of this.editor.workspace.objects) {
      if (this.editor.renderer(id) !== 'play' || this.bases.has(id)) continue
      this.own(id)
      this.bases.set(id, this.editor.game)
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
    for (const release of this.releases.values()) release()
    return Promise.all(this.closing)
  }
}
