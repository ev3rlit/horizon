import { parseWorld, type World } from './world.js'
import { Transport, FlyCamera, evaluate, type Frame } from './time.js'
import { frameTime } from './shot.js'
import type { Geometry } from './compile.js'

export interface Stage {
  // Opt in only when both compiled geometry and stage resources stay valid.
  // A successful reload supplies all changing values through the next Frame.
  canReuse?(world: World): boolean
  draw(frame: Frame): void
  dispose(): void
}
export interface Renderer {
  prepare(world: World, data: Geometry): Stage
  resize(w: number, h: number): void
  dispose(): void
}
export type Compiler = (world: World, signal: AbortSignal) => Promise<Geometry>

export class Runtime {
  private pending?: AbortController
  private stage?: Stage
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
      let stage = this.stage
      if (!preserve || !stage?.canReuse?.(next)) {
        const data = await this.compile(next, pending.signal)
        if (pending.signal.aborted) return false
        stage = this.renderer.prepare(next, data)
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
        if (stage !== this.stage) stage.dispose()
        this.draw()
        throw error
      }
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
    this.renderer.dispose()
  }
}
