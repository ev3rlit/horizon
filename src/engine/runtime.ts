import { trailGuide, trailWalker } from './walk.js'
import { surfaceAt, terrainProbe, faceFields, substrateAt } from './rocks.js'
import { parseWorld, type World } from './world.js'
import { Transport, FlyCamera, evaluate, type Frame } from './time.js'
import { reference } from './policy.js'
import { fitSurveyViews } from './survey.js'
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
  // Optional physical surfaces that exist only in the selected backend's
  // local asset pack. Kept separate from the surveyed terrain and hydrology.
  viewObstacles?(world: World, data: Geometry): ((x: number, z: number) => number) | undefined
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
function inspect(terrain: Geometry['terrain'], level?: number) {
  const bed = (x: number, z: number) => surfaceAt(terrain, x, z)
  return Object.freeze({
    bed,
    level,
    triangles: terrain.indices.length / 3,
    piedmont:
      terrain.piedmont &&
      Object.freeze({
        budget: Object.freeze({ ...terrain.piedmont.budget }),
        sample: (x: number, z: number) => substrateAt(terrain, x, z)!,
      }),
    sand:
      terrain.sandBudget &&
      Object.freeze({
        deposited: terrain.sandBudget.deposited,
        removed: terrain.sandBudget.removed,
        offset(x: number, z: number) {
          const ids: [number, number, number] = [0, 0, 0]
          surfaceAt(terrain, x, z, ids)
          return faceFields(terrain, ids, x, z).sample(terrain.sandBudget!.offsets)
        },
      }),
    probe: (x: number, z: number) => terrainProbe(terrain, x, z),
    floor: (x: number, z: number) => Math.max(bed(x, z), level ?? -Infinity),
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

export class Runtime {
  private pending?: AbortController
  private stage?: Stage
  private committed?: CompiledWorld
  private currentSurface?: TerrainView
  private walker?: ReturnType<typeof trailWalker>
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
  async load(source: string, mode: boolean | StartView | { fitSurvey: true } = false) {
    if (this.closed) throw new Error('종료된 런타임입니다.')
    this.pending?.abort()
    const pending = (this.pending = new AbortController())
    try {
      let next = parseWorld(source)
      const fit = typeof mode === 'object' && mode !== null && 'fitSurvey' in mode
      const preserve = mode === true || fit
      // Resolve an explicit start before allocating a candidate. The trial
      // draw is the requested view, even when it is far from frame zero.
      const view = typeof mode === 'boolean' || fit ? undefined : resolveStart(next, mode)
      let stage = this.stage,
        compiled = this.committed
      let edit: StageEdit | undefined
      let obstacles: ((x: number, z: number) => number) | undefined
      if (!preserve || !stage?.canReuse?.(next)) {
        const data = await this.compile(
          next,
          pending.signal,
          preserve && stage?.edit ? this.committed : undefined,
        )
        if (pending.signal.aborted) return false
        if (
          this.committed &&
          (fit || (preserve && this.manual && data.terrain !== this.committed.data.terrain))
        )
          obstacles = this.renderer.viewObstacles?.(next, data)
        // Only an explicit authoring request may rewrite stored cameras.
        // Fit before creating or mutating renderer objects, so a rejected
        // path leaves the previous document and stage untouched.
        if (fit && this.committed)
          next = fitSurveyViews(next, this.committed.data.terrain, data.terrain, data.rocks, obstacles)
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
      let walker = preserve ? this.walker : undefined
      // A failed trial must leave both the old pose and height query alive.
      const surface =
        compiled &&
        (compiled.data.terrain !== this.committed?.data.terrain ||
          next.water?.level !== this.world?.water?.level)
          ? inspect(compiled.data.terrain, next.water?.level)
          : this.currentSurface
      if (
        manual &&
        manual.clearance === undefined &&
        surface &&
        this.currentSurface &&
        ((surface.piedmont && this.currentSurface.piedmont && surface !== this.currentSurface) ||
          (fit && next.terrain.ledges && obstacles))
      ) {
        const pose = manual.pose()
        const [x, y, z] = pose.eye
        if (Math.max(Math.abs(x), Math.abs(z)) <= 16000) {
          // Changing only the outcrop seed retains the bed and the
          // operator's height unless a new overhang intersects the lens.
          const altitude =
            surface === this.currentSurface
              ? y
              : surface.floor(x, z) + Math.max(0.2, y - this.currentSurface.floor(x, z))
          const adjustment = Math.max(altitude, (obstacles?.(x, z) ?? -Infinity) + 0.2) - y
          if (adjustment) {
            pose.eye[1] += adjustment
            pose.target[1] += adjustment
            manual = new FlyCamera(pose)
          }
        }
      }
      if (manual?.clearance !== undefined && surface && surface !== this.currentSurface) {
        const path = next.terrain.elevation?.trail
        // An edited outcrop or drainage layer changes the floor. Rebind
        // a locked walk to the candidate surface without turning the lens.
        // A moved centreline instead keeps the operator's horizontal spot.
        if (
          walker?.camera === manual &&
          path &&
          JSON.stringify(path.points) === JSON.stringify(this.world?.terrain.elevation?.trail?.points)
        ) {
          const { station, reverse } = walker.location
          walker = trailWalker(trailGuide(path), surface.floor, station, reverse, manual.clearance)
          walker.camera.yaw = manual.yaw
          walker.camera.pitch = manual.pitch
          walker.camera.fov = manual.fov
          manual = walker.camera
        } else {
          const aligned = new FlyCamera(manual.pose())
          aligned.follow(surface.floor, manual.clearance)
          manual = aligned
        }
      }
      try {
        stage.draw(evaluate(next, clock.time, manual?.pose()))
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
      this.clock = clock
      this.manual = manual
      this.walker = walker?.camera === manual ? walker : undefined
      if (previous !== stage) previous?.dispose()
      return true
    } catch (e) {
      if (pending.signal.aborted) return false
      throw e
    }
  }
  // Coalesce interactive changes into the host's next animation frame.
  // Return false without mutating anything if this edit requires generation.
  update(source: string) {
    const next = parseWorld(source)
    if (this.closed || !this.stage?.canReuse?.(next)) return false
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
    this.setFly(false)
    this.clock.seek(t)
  }
  frameAt(index: number, rate?: number) {
    if (!this.world || this.closed) throw new Error('열려 있는 월드가 없습니다.')
    return evaluate(this.world, frameTime(index, rate))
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
    const restore = current ? at : evaluate(this.world, this.clock.time, fly)
    return this.renderer.capture(this.stage, at, restore, size)
  }
  draw(frame?: Frame) {
    if (this.world) this.stage?.draw(frame ?? evaluate(this.world, this.clock.time, this.manual?.pose()))
  }
  setTerrainFollow(active: boolean, clearance = 1.7) {
    if (!this.currentSurface || !this.world || this.closed) return false
    if (active) {
      if (!Number.isFinite(clearance)) throw new RangeError('지표 위 높이를 확인하세요.')
      this.setFly(true)
      this.manual!.follow(this.currentSurface.floor, clearance)
    } else this.manual?.follow()
    this.walker = undefined
    return true
  }
  get onTrail() {
    return this.walker && this.walker.camera === this.manual ? this.walker.location : undefined
  }
  followTrail(active: boolean, reverse = false) {
    if (!active) {
      this.walker = undefined
      return true
    }
    const path = this.world?.terrain.elevation?.trail
    if (!path || !this.world || this.closed) return false
    const [x, , z] = this.manual?.eye ?? evaluate(this.world, this.clock.time).pose.eye
    return this.placeOnTrail(trailGuide(path).nearest(x, z).station, reverse, this.manual?.clearance)
  }
  placeOnTrail(metres: number, reverse = false, clearance = 1.7) {
    const path = this.world?.terrain.elevation?.trail
    if (!path || !this.currentSurface || this.closed) return false
    const walker = trailWalker(trailGuide(path), this.currentSurface.floor, metres, reverse, clearance)
    this.clock.playing = false
    this.walker = walker
    this.manual = walker.camera
    return true
  }
  moveCamera(forward: number, right: number, up: number, distance: number) {
    if (this.closed || !this.world) return
    if (![forward, right, up, distance].every(Number.isFinite))
      throw new RangeError('이동량을 확인하세요.')
    this.setFly(true)
    if (this.walker && this.manual === this.walker.camera && !right) {
      const scale = distance / Math.max(1, Math.hypot(forward, up))
      this.walker.advance(forward * scale, up * scale)
    } else {
      this.walker = undefined
      this.manual?.move(forward, right, up, distance)
    }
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
    this.manual!.follow(this.currentSurface.floor, clearance)
    this.walker = undefined
    return true
  }
  setFly(active: boolean) {
    if (!active) {
      this.walker = undefined
      this.manual = undefined
    } else if (this.world && !this.manual)
      this.manual = new FlyCamera(evaluate(this.world, this.clock.time).pose)
  }
  dispose() {
    if (this.closed) return this.closing ?? Promise.resolve()
    this.closed = true
    this.pending?.abort()
    this.stage?.dispose()
    this.stage = undefined
    this.committed = undefined
    this.currentSurface = undefined
    this.walker = undefined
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
