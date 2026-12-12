import { parseWorld, type World } from './world.js'
import { Transport, FlyCamera, evaluate, type Frame } from './time.js'
import { frameTime } from './shot.js'
import { geometryKeys, type CompiledWorld, type Geometry } from './compile.js'

export interface StageEdit {
  commit(): void
  rollback(): void
}
export interface Stage {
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
  resize(w: number, h: number): void
  dispose(): void
}
export type Compiler = (world: World, signal: AbortSignal, previous?: CompiledWorld) => Promise<Geometry>

export class Runtime {
  private pending?: AbortController
  private stage?: Stage
  private committed?: CompiledWorld
  private closed = false
  world?: World
  clock = new Transport(1)
  manual?: FlyCamera
  constructor(
    readonly renderer: Renderer,
    private compile: Compiler,
  ) {}
  async load(source: string, preserve = false) {
    if (this.closed) throw new Error('Engine closed')
    this.pending?.abort()
    const pending = (this.pending = new AbortController())
    try {
      const next = parseWorld(source)
      let stage = this.stage,
        compiled = this.committed
      let edit: StageEdit | undefined
      if (!preserve || !stage?.canReuse?.(next)) {
        const data = await this.compile(
          next,
          pending.signal,
          preserve && stage?.edit ? this.committed : undefined,
        )
        if (pending.signal.aborted) return false
        compiled = { data, keys: geometryKeys(next) }
        if (preserve) edit = stage?.edit?.(next, data)
        if (!edit || !stage) stage = this.renderer.prepare(next, data)
      }
      const clock = new Transport(next.camera.at(-1)!.at)
      clock.loop = this.clock.loop
      clock.rate = this.clock.rate
      if (preserve) clock.seek(this.clock.time)
      clock.playing = this.clock.playing
      const manual = preserve ? this.manual : undefined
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
      const previous = this.stage
      this.stage = stage
      this.world = next
      this.clock = clock
      this.manual = manual
      if (previous !== stage) previous?.dispose()
      return true
    } catch (e) {
      if (pending.signal.aborted) return false
      throw e
    }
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
    return evaluate(this.world, frameTime(index, rate))
  }
  draw(frame?: Frame) {
    if (this.world) this.stage?.draw(frame ?? evaluate(this.world, this.clock.time, this.manual?.pose()))
  }
  setFly(active: boolean) {
    if (!active) this.manual = undefined
    else if (this.world && !this.manual)
      this.manual = new FlyCamera(evaluate(this.world, this.clock.time).pose)
  }
  dispose() {
    if (this.closed) return
    this.closed = true
    this.pending?.abort()
    this.stage?.dispose()
    this.stage = undefined
    this.committed = undefined
    this.renderer.dispose()
  }
}
