import { Screen } from '../../../../src/engine/ui'
import { EngineFault, type EngineIssue } from '../../../../src/engine/result'
import { gameRoot } from '../../../../src/game-ui/react'
import { WeatherHud } from '../../../../src/game-ui/weather'
import { WidgetFile } from '../model/widgets'
import type { Scene } from './scene'

// The same reconciler, component, layout and frame bindings as the game.
// Only painting and hit testing are local to a particular tool's DOM.
export class Hud {
  private version = 0
  private subscribers = new Set<() => void>()
  private stop: () => void
  private root: ReturnType<typeof gameRoot>
  readonly screen: Screen
  custom = false
  get file() {
    return (this.document ??= new WidgetFile())
  }
  show(custom: boolean) {
    if (custom) {
      if (!this.custom) this.root.render(null)
      this.screen.commit(this.file.current.tree)
    } else if (this.custom) this.root.render(<WeatherHud />)
    this.custom = custom
  }
  constructor(
    scene: Scene,
    report: (e: unknown) => void,
    private document?: WidgetFile,
  ) {
    const onError = (error: EngineIssue) => report(new EngineFault(error))
    this.screen = new Screen({
      onError,
      paint: () => {
        this.version++
        this.subscribers.forEach((update) => update())
      },
    })
    this.root = gameRoot(this.screen, { onError })
    this.root.render(<WeatherHud />)
    this.stop = scene.observeFrame(({ frame }) => this.screen.present(frame))
  }
  get commits() {
    return this.root.commits
  }
  subscribe = (update: () => void) => {
    this.subscribers.add(update)
    return () => {
      this.subscribers.delete(update)
    }
  }
  versionOf = () => this.version
  dispose() {
    this.subscribers.clear()
    this.stop()
    this.root.dispose()
  }
}
