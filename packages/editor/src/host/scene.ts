import { Runtime, type Compiler, type PresentedFrame } from '../../../engine/src/runtime'
import type { World } from '../../../engine/src/world'
import { generate } from '../../../../src/host/worker'
import { StageGroup } from './stage'
import { View } from './view'

export interface SceneEvents {
  update: () => void
  error: (e: unknown) => void
  select: (tool: string, id: string) => void
}

// A single scheduler per simulation. Reparenting a tool changes neither the
// runtime nor the number of subscriptions. Paused scenes do not spin a RAF.
export class Scene {
  presentation?: import('./presentation').Presentation
  private group = new StageGroup()
  private readonly warm = new Set<View>()
  private readonly warmLimit = 2
  get sections() {
    return this.group.sections
  }
  private frames = 0
  private compiles = 0
  private installations = 0
  private created = 0
  private released = 0
  private closing = false
  private chain: Promise<unknown> = Promise.resolve()
  private last = 0
  private lastRefresh = 0
  private raf = 0
  private stop: () => void
  private listeners = 0
  background = false
  observeFrame(fn: (frame: PresentedFrame) => void) {
    const unsubscribe = this.runtime.subscribeFrame(fn, this.events.error)
    this.listeners++
    let active = true
    return () => {
      if (!active) return
      active = false
      this.listeners--
      unsubscribe()
    }
  }
  private readonly hidden = () => {
    this.last = performance.now()
  }
  readonly views = new Map<string, View>()
  readonly runtime = new Runtime(this.group, (...args) => {
    this.compiles++
    return this.compile(...args)
  })
  constructor(
    private events: SceneEvents,
    private compile: Compiler = generate,
  ) {
    this.stop = this.observeFrame(() => this.frames++)
    document.addEventListener('visibilitychange', this.hidden)
  }
  // Serialize membership changes with preparation. The active stage can be
  // drawn while a replacement is being compiled by the worker.
  private queue<T>(job: () => Promise<T>) {
    const pending = this.chain.then(job)
    this.chain = pending.catch(() => {})
    return pending
  }
  private activate(view: View) {
    void this.queue(async () => {
      if (view.abort.signal.aborted || !(await view.activate())) return
      try {
        await this.group.add(view)
      } catch (error) {
        await view.park()
        throw error
      }
      this.invalidate()
      this.events.update()
    }).catch(this.events.error)
  }
  // Preserve the two most recently hidden stages for fast tab switching.
  // Membership changes serialize with world installs, so an old stage can
  // never replace a new one after returning to a tab.
  private visibility(view: View, visible: boolean) {
    // A focus command must become stale even if the view is hidden only
    // briefly and no frame is scheduled while it is off screen.
    this.events.update()
    if (visible) {
      this.warm.delete(view)
      if (view.parked) this.activate(view)
      return
    }
    this.warm.add(view)
    if (this.warm.size <= this.warmLimit) return
    const oldest = this.warm.values().next().value!
    this.warm.delete(oldest)
    void this.queue(async () => {
      if (oldest.abort.signal.aborted || oldest.visible || this.warm.has(oldest) || oldest.parked) return
      this.group.remove(oldest)
      await oldest.park()
      this.events.update()
    }).catch(this.events.error)
  }
  attach(id: string, element: HTMLElement) {
    const previous = this.views.get(id)
    if (previous) {
      element.append(previous.canvas)
      return previous
    }
    const view = new View(id, ++this.created, {
      invalidate: this.invalidate,
      error: this.events.error,
      play: () => this.toggle(),
      visibility: (visible) => this.visibility(view, visible),
      pick: (x, y) => {
        if (Math.abs(x) > 1 || Math.abs(y) > 1) return
        const feature = this.group.pick(view, x, y)
        if (feature) this.events.select(id, feature)
      },
    })
    this.views.set(id, view)
    element.append(view.canvas)
    view.observe()
    this.activate(view)
    return view
  }
  release(id: string) {
    const view = this.views.get(id)
    if (!view) return
    this.views.delete(id)
    this.warm.delete(view)
    view.disconnect()
    view.visible = false
    view.canvas.remove()
    void this.queue(async () => {
      this.group.remove(view)
      await view.releaseDevice()
      this.released++
      this.events.update()
    }).catch(this.events.error)
  }
  install(world: World, reset = false, valid?: () => boolean) {
    if (this.presentation) {
      const view = this.presentation
      return this.queue(async () => {
        if (this.closing || valid?.() === false) throw new Error('panel.stale')
        view.validate(world)
        this.installations++
      })
    }
    return this.queue(async () => {
      if (this.closing || !(await this.runtime.load(world, reset ? { frame: 0 } : true, valid)))
        throw new Error('월드 적용이 취소되었습니다.')
      this.installations++
      this.events.update()
    })
  }
  invalidate = () => {
    if (!this.raf && !this.closing) {
      if (!this.last) this.last = performance.now()
      this.raf = requestAnimationFrame(this.tick)
    }
  }
  private tick = (now: number) => {
    this.raf = 0
    if (this.closing) return
    const dt = Math.max(0, (now - this.last) / 1000)
    this.last = now
    try {
      let moving = false
      for (const view of this.views.values()) moving = view.move(dt) || moving
      const { clock } = this.runtime
      const active =
        this.background ||
        [...this.views.values()].some((view) => view.visible && view.canvas.isConnected)
      if (active) clock.advance(dt)
      this.runtime.draw()
      const running = active && (moving || clock.playing)
      if (!running || now - this.lastRefresh >= 65) {
        this.events.update()
        this.lastRefresh = now
      }
      if (running) this.invalidate()
      else this.last = 0
    } catch (err) {
      this.runtime.clock.playing = false
      this.events.error(err)
    }
  }
  toggle() {
    const { clock } = this.runtime
    if (clock.playing) clock.playing = false
    else {
      clock.play()
      this.last = performance.now()
    }
    this.invalidate()
  }
  seek(frame: number) {
    this.runtime.seekFrame(frame)
    this.invalidate()
  }
  metrics() {
    const { clock, displayed } = this.runtime
    const views = [...this.views.values()].map((view) => view.metrics())
    return {
      ready: !!displayed && views.some((v) => v.draws > 0),
      loops: this.closing ? 0 : 1,
      pendingFrames: this.raf ? 1 : 0,
      subscriptions: this.listeners,
      frames: this.frames,
      created: this.created,
      released: this.released,
      compiles: this.compiles,
      installations: this.installations,
      time: clock.time,
      playing: clock.playing,
      generation: displayed?.generation,
      views,
      inputs: this.runtime.recording().length,
      clouds: displayed?.frame.environment.clouds,
      background: this.background,
    }
  }
  async dispose() {
    if (this.closing) return this.chain
    this.closing = true
    this.presentation?.dispose()
    this.stop()
    cancelAnimationFrame(this.raf)
    this.raf = 0
    document.removeEventListener('visibilitychange', this.hidden)
    for (const id of this.views.keys()) this.release(id)
    return this.queue(() => this.runtime.dispose())
  }
}
