import type { ErrorHandling, Output } from './composition/simulation.js'
import type { Ref, EventValue } from './composition/schema.js'
import { asIssue, issue, attempt, err, EngineFault, type EngineIssue } from './result.js'
import { receivers } from './subscription.js'
import { walkingSurface } from './walking.js'
import { surfaceAt, terrainProbe } from './rocks.js'
import { defineWorld, parseWorld, type World } from './world.js'
import { timeline, type Timeline } from './composition/frame.js'
import { Transport, FlyCamera, evaluate, type Frame } from './time.js'
import { reference } from './policy.js'
import { frameTime } from './shot.js'
import { geometryKeys, type CompiledWorld, type Geometry } from './compile.js'

export interface StageEdit {
  commit(): void
  rollback(): void
}
export interface Stage {
  // An optional backend check of a *new*, uncommitted stage. The current
  // stage stays drawable while shader compilation is in flight.
  ready?: Promise<void>
  // Opt in only when both compiled geometry and stage resources stay valid.
  // A successful reload supplies all changing values through the next Frame.
  canReuse?(world: World): boolean
  // Install only changed resources for a trial draw. Return undefined if
  // a material or backend change requires preparing a separate stage.
  edit?(world: World, data: Geometry): StageEdit | undefined
  pick?(x: number, y: number): string | undefined
  draw(frame: Frame): void
  dispose(): void
}
export interface Renderer {
  prepare(world: World, data: Geometry): Stage
  // The current preview shares its frame with restore. In that one case
  // drawing the requested frame also restores the live viewport.
  capture?(
    stage: Stage,
    frame: Frame,
    restore: Frame,
    size?: { width: number; height: number },
  ): Promise<Uint8Array<ArrayBuffer>>
  resize(w: number, h: number): void
  dispose(): void | Promise<void>
}
export type Compiler = (world: World, signal: AbortSignal, previous?: CompiledWorld) => Promise<Geometry>

// A read-only query over the committed CPU triangles. Never recalculate
// procedural heights from the current (possibly uncommitted) world draft.
function inspect(terrain: Geometry['terrain'], level?: number, rocks?: Geometry['rocks']) {
  const bed = (x: number, z: number) => surfaceAt(terrain, x, z)
  const floor = (x: number, z: number) => Math.max(bed(x, z), level ?? -Infinity)
  return Object.freeze({
    bed,
    level,
    triangles: terrain.indices.length / 3,
    probe: (x: number, z: number) => terrainProbe(terrain, x, z),
    floor,
    walking: rocks ? walkingSurface(floor, rocks) : floor,
  })
}
export type TerrainView = ReturnType<typeof inspect>

/** Start a fresh world paused on a path sample or a saved view. */
export type StartView = { frame: number; bookmark?: never } | { bookmark: string; frame?: never }

function resolveStart(world: World, view: StartView) {
  if (!view || (view.frame === undefined) === (view.bookmark === undefined))
    throw new RangeError('시작 프레임이나 북마크 중 하나를 지정하세요.')
  if (view.frame !== undefined) return { time: frameTime(view.frame) }
  const mark = world.bookmarks?.find((entry) => entry.id === view.bookmark)
  if (!mark) throw new Error('북마크를 찾을 수 없습니다.')
  return { time: frameTime(mark.frame), camera: new FlyCamera(mark) }
}

export type PresentedFrame = Readonly<{ frame: Frame; world: World; generation: number }>
type FrameObserver = { notify: (frame: PresentedFrame) => void; fail?: (error: EngineIssue) => void }
export class Runtime {
  private observers = receivers<[PresentedFrame]>()
  private presented?: PresentedFrame
  private generation = 0
  get displayed() {
    return this.presented
  }
  /** The exact frame used for the drawing, after a successful stage commit.
   * UI failures cannot roll back a world or run the frame a second time. */
  subscribeFrame(notify: FrameObserver['notify'], fail?: FrameObserver['fail']) {
    if (this.closed) throw new EngineFault(issue('runtime.disposed', { kind: 'cancelled' }))
    const observer = { notify, fail }
    const stop = this.observers.subscribe((frame) => this.deliver(observer, frame))
    if (this.presented) this.deliver(observer, this.presented)
    return stop
  }
  private deliver(observer: FrameObserver, frame: PresentedFrame) {
    try {
      observer.notify(frame)
    } catch (error) {
      try {
        observer.fail?.(
          issue('delivery.frame', {
            phase: 'effect',
            context: { committed: true, time: frame.frame.t },
            cause: asIssue(error, 'effect', 'ui.render'),
          }),
        )
      } catch {
        /* The presentation is already committed. */
      }
    }
  }
  private present(frame: Frame) {
    this.presented = { frame, world: this.world!, generation: this.generation }
    this.observers.deliver(this.presented)
  }
  private pending?: AbortController
  private stage?: Stage
  private committed?: CompiledWorld
  private currentSurface?: TerrainView
  private playback?: Timeline
  read(ref: Ref) {
    if (!this.playback || this.playback.score.enabled === false)
      throw new EngineFault(issue('runtime.unavailable'))
    return this.playback.read(this.clock.time, ref)
  }
  trySend(event: string, value: EventValue = 1, entity?: string) {
    if (!this.playback || this.playback.score.enabled === false)
      return err(issue('runtime.unavailable', { kind: 'rejection' }))
    return this.playback.trySend(this.clock.time, event, value, entity)
  }
  /** Receivers are scoped to this playback and discarded when it is replaced. */
  subscribeOutput(listener: (output: Output) => void) {
    if (!this.playback || this.playback.score.enabled === false)
      throw new EngineFault(issue('runtime.unavailable', { kind: 'rejection' }))
    return this.playback.subscribeOutput(listener)
  }
  subscribeSimulationError(listener: (error: EngineIssue, handling: ErrorHandling) => void) {
    if (!this.playback || this.playback.score.enabled === false)
      throw new EngineFault(issue('runtime.unavailable', { kind: 'rejection' }))
    return this.playback.subscribeError(listener)
  }
  /** Compare within one playback generation to detect a live branch,
   * even when the new input was rejected or replaced a single future one. */
  get recordingRevision() {
    return this.playback?.recordingRevision ?? 0
  }
  recording() {
    return this.playback?.recording() ?? []
  }
  restartSimulation() {
    return attempt(() => {
      if (!this.playback || this.playback.score.enabled === false)
        throw new EngineFault(issue('runtime.unavailable', { kind: 'rejection' }))
      this.playback.restart()
      this.clock.seek(0)
      return this.clock.time
    })
  }
  inspectSimulation() {
    if (!this.playback || !this.world) return
    return {
      ...this.playback.inspect(this.clock.time),
      preview: this.playback.sample(this.world, this.clock.time),
    }
  }
  get terrain() {
    return this.currentSurface
  }
  private checking = new Set<Promise<void>>()
  private closed = false
  private closing?: Promise<void>
  world?: World
  clock = new Transport(1)
  manual?: FlyCamera
  constructor(
    readonly renderer: Renderer,
    private compile: Compiler,
  ) {}
  private selectPlayback(next: World, preserve: boolean) {
    if (!next.simulation) return
    const current = this.playback
    // Parsed declarations are detached. Compare only during authoring edits,
    // never in the frame loop. A new document load always owns a new cursor.
    if (
      preserve &&
      current &&
      next.seed === current.seed &&
      JSON.stringify(next.simulation) === JSON.stringify(current.score)
    ) {
      next.simulation = current.score
      return current
    }
    return timeline(next.simulation, next.seed)
  }
  /** Keep the current stage when the owner withdraws a request during preparation. */
  async load(source: string | World, mode: boolean | StartView = false, valid?: () => boolean) {
    if (this.closed) throw new Error('종료된 런타임입니다.')
    this.playback?.assertIdle()
    if (valid && !valid()) return false
    this.pending?.abort()
    const pending = (this.pending = new AbortController())
    let playback: Timeline | undefined
    try {
      const next = typeof source === 'string' ? parseWorld(source) : defineWorld(source)
      const preserve = mode === true
      playback = this.selectPlayback(next, preserve)
      // Resolve an explicit start before allocating a candidate. The trial
      // draw is the requested view, even when it is far from frame zero.
      const view = typeof mode === 'boolean' ? undefined : resolveStart(next, mode)
      let stage = this.stage,
        compiled = this.committed
      let edit: StageEdit | undefined
      if (!preserve || !stage?.canReuse?.(next)) {
        const data = await this.compile(
          next,
          pending.signal,
          preserve && stage?.edit ? this.committed : undefined,
        )
        if (pending.signal.aborted || (valid && !valid())) return false
        compiled = { data, keys: geometryKeys(next) }
        if (preserve) edit = stage?.edit?.(next, data)
        if (!edit || !stage) {
          stage = this.renderer.prepare(next, data)
          const ready = stage.ready
          if (ready) {
            this.checking.add(ready)
            try {
              await ready
              pending.signal.throwIfAborted()
            } catch (error) {
              stage.dispose()
              throw error
            } finally {
              this.checking.delete(ready)
            }
          }
        }
      }
      const clock = new Transport(next.camera.at(-1)!.at)
      clock.loop = this.clock.loop
      clock.rate = this.clock.rate
      clock.seek(preserve ? this.clock.time : (view?.time ?? 0))
      clock.playing = view ? false : this.clock.playing
      let manual = preserve ? this.manual : view?.camera
      // A failed trial must leave both the old pose and height query alive.
      const surface =
        compiled &&
        (compiled.data.terrain !== this.committed?.data.terrain ||
          next.water?.level !== this.world?.water?.level ||
          !!next.terrain.elevation?.alpine !== !!this.world?.terrain.elevation?.alpine ||
          ((!!next.terrain.elevation?.alpine || next.terrain.profile==='coast') && compiled.data.rocks !== this.committed?.data.rocks))
          ? inspect(
              compiled.data.terrain,
              next.water?.level,
              next.terrain.elevation?.alpine || next.terrain.profile==='coast' ? compiled.data.rocks : undefined,
            )
          : this.currentSurface
      if (manual?.clearance !== undefined && surface && surface !== this.currentSurface) {
        const aligned = new FlyCamera(manual.pose())
        aligned.follow(surface.walking, manual.clearance)
        manual = aligned
      }
      let frame: Frame
      try {
        // A replacement may be revoked while its shaders are being prepared.
        // Do not draw it, update the clock or notify subscribers in that case.
        if (valid && !valid()) {
          edit?.rollback()
          if (stage !== this.stage) stage.dispose()
          return false
        }
        frame = evaluate(next, clock.time, manual?.pose(), playback)
        stage.draw(frame)
      } catch (error) {
        edit?.rollback()
        if (stage !== this.stage) stage.dispose()
        this.draw()
        throw error
      }
      edit?.commit()
      this.committed = compiled
      this.currentSurface = surface
      const previous = this.stage
      this.stage = stage
      this.world = next
      if (!preserve || !this.generation || this.playback !== playback) this.generation++
      if (this.playback !== playback) this.playback?.dispose()
      this.playback = playback
      this.clock = clock
      this.manual = manual
      if (previous !== stage) previous?.dispose()
      this.present(frame)
      return true
    } catch (e) {
      if (pending.signal.aborted) return false
      throw e
    } finally {
      if (playback !== this.playback) playback?.dispose()
    }
  }
  // Coalesce interactive changes into the host's next animation frame.
  // Return false without mutating anything if this edit requires generation.
  update(source: string | World) {
    this.playback?.assertIdle()
    const next = typeof source === 'string' ? parseWorld(source) : defineWorld(source)
    if (this.closed || !this.stage?.canReuse?.(next)) return false
    const playback = this.selectPlayback(next, true)
    if (this.playback !== playback) {
      try {
        playback?.sample(next, Math.min(this.clock.time, next.camera.at(-1)!.at))
      } catch (error) {
        playback?.dispose()
        throw error
      }
      this.generation++
      this.playback?.dispose()
      this.playback = playback
    }
    this.pending?.abort()
    this.world = next
    this.clock.duration = next.camera.at(-1)!.at
    this.clock.seek(this.clock.time)
    return true
  }
  recall(id: string) {
    const mark = this.world?.bookmarks?.find((entry) => entry.id === id)
    if (!mark || this.closed) return false
    this.seekFrame(mark.frame)
    this.manual = new FlyCamera(mark)
    return true
  }
  // Normalized viewport coordinates in [-1,1], with +Y up.
  pick(x: number, y: number) {
    if (!(Math.abs(x) <= 1 && Math.abs(y) <= 1)) return
    return this.stage?.pick?.(x, y)
  }
  seekFrame(index: number, rate?: number) {
    const t = frameTime(index, rate)
    this.clock.playing = false
    this.manual = undefined
    this.clock.seek(t)
  }
  frameAt(index: number, rate?: number) {
    if (!this.world || this.closed) throw new Error('열려 있는 월드가 없습니다.')
    try {
      return evaluate(this.world, frameTime(index, rate), undefined, this.playback)
    } finally {
      if (this.playback && this.playback.score.enabled !== false)
        this.playback.sample(this.world, this.clock.time)
    }
  }
  async capture({
    frame,
    rate,
    quality = 'preview',
    manual = false,
  }: {
    frame: number
    rate?: number
    quality?: 'preview' | 'reference'
    manual?: boolean
  }) {
    if (!this.stage || !this.world || !this.renderer.capture)
      throw new Error('현재 렌더러에서 PNG 캡처를 사용할 수 없습니다.')
    const at = this.frameAt(frame, rate)
    const fly = this.manual?.pose()
    if (manual && fly) at.pose = fly
    const size = quality === 'reference' ? reference : undefined
    if (size) at.render = { ...at.render, resolution: 1 }
    // A displayed frame number rounds continuous time. Even sub-frame wind
    // or manual camera differences must survive readback, so compare exact
    // simulation time and camera source, never just the HUD frame number.
    const current = !size && at.t === this.clock.time && (!fly || manual)
    const restore = current ? at : evaluate(this.world, this.clock.time, fly, this.playback)
    return this.renderer.capture(this.stage, at, restore, size)
  }
  draw(frame?: Frame) {
    if (!this.world || !this.stage) return
    if (!frame && this.clock.playing && this.playback?.score.enabled !== false)
      this.playback?.playTo(this.clock.time)
    const current = frame ?? evaluate(this.world, this.clock.time, this.manual?.pose(), this.playback)
    this.stage.draw(current)
    this.present(current)
  }
  setTerrainFollow(active: boolean, clearance = 1.7) {
    if (!this.currentSurface || !this.world || this.closed) return false
    if (active) {
      if (!Number.isFinite(clearance)) throw new RangeError('지표 위 높이를 확인하세요.')
      this.setFly(true)
      this.manual!.follow(this.currentSurface.walking, clearance)
    } else this.manual?.follow()
    return true
  }
  placeCamera(x: number, z: number, clearance = 1.7) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || Math.max(Math.abs(x), Math.abs(z)) > 16000)
      throw new RangeError('지형 범위를 벗어났습니다.')
    if (!this.currentSurface || !this.world || this.closed) return false
    if (!Number.isFinite(clearance)) throw new RangeError('지표 위 높이를 확인하세요.')
    this.setFly(true)
    this.clock.playing = false
    this.manual!.eye[0] = x
    this.manual!.eye[2] = z
    this.manual!.follow(this.currentSurface.walking, clearance)
    return true
  }
  setFly(active: boolean) {
    if (!active) this.manual = undefined
    else if (this.world && !this.manual)
      this.manual = new FlyCamera(evaluate(this.world, this.clock.time).pose)
  }
  dispose() {
    if (this.closed) return this.closing ?? Promise.resolve()
    this.playback?.assertIdle()
    this.closed = true
    this.pending?.abort()
    this.stage?.dispose()
    this.stage = undefined
    this.committed = undefined
    this.currentSurface = undefined
    this.playback?.dispose()
    this.playback = undefined
    this.observers.clear()
    this.presented = undefined
    this.manual = undefined
    this.world = undefined
    this.clock.playing = false
    const release = () => this.renderer.dispose()
    this.closing = this.checking.size
      ? Promise.allSettled(this.checking).then(release)
      : Promise.resolve(release())
    return this.closing
  }
}
