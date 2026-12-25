import './viewport.css'
import { launch } from './platform'
import { Runtime } from '../../../packages/engine/src/runtime'
import { clamp, cameraAt } from '../../../packages/engine/src/time'
import { frameIndex, frameTime } from '../../../packages/engine/src/shot'
import type { ThreeRenderer } from '../../../src/three/renderer'
import { debugViews, supportsMRT, type DebugView } from '../../../src/three/debug-pipeline'
import { passTimings } from '../../../src/three/diagnostics'
import { lastDepthLevel } from '../../../src/three/depth-pyramid'
import { generate } from '../../../src/host/worker'
import { download } from './download'

// Both hosts own exactly one viewport, loop and set of input listeners.
export class Viewport {
  readonly engine: Runtime
  private frame = 0
  protected pending = 0
  private last = performance.now()
  private lastUI = 0
  private timer?: number
  private keys = new Set<string>()
  protected abort = new AbortController()
  private dirty = true
  private samples: number[] = []
  private moving = false
  private lastDraw = 0
  private drawn = false
  private settleFrames = 0
  capturing = false
  private flySpeed = 180
  private terrainSpeed = 3
  get following() {
    return this.engine.manual?.clearance !== undefined
  }
  get speed() {
    return this.following ? this.terrainSpeed : this.flySpeed
  }
  set speed(value: number) {
    if (this.following) this.terrainSpeed = value
    else this.flySpeed = value
  }
  active = ''
  loading = true
  private message = ''
  get error(): string {
    return this.renderer.lost.aborted ? this.renderer.lost.reason.message : this.message
  }
  set error(text: string) {
    this.message = text
  }
  notice = ''
  private showMetrics = false
  gpuMs: number | null = null
  gpuPasses: ReturnType<typeof passTimings> = []
  private lastGpu = -Infinity
  get diagnosticViews() {
    const all = Object.keys(debugViews) as DebugView[]
    return supportsMRT(this.renderer.device) ? all : all.slice(0, 2)
  }
  get maxDepthLevel() {
    return this.renderer.device.floatTarget ? lastDepthLevel(this.canvas.width, this.canvas.height) : 0
  }
  inspect(view: DebugView, level = 0) {
    this.renderer.setDebugView(view, clamp(level, 0, this.maxDepthLevel))
    this.gpuMs = null
    this.gpuPasses = []
    this.lastGpu = -Infinity
    this.invalidate()
  }
  get perf() {
    return this.showMetrics
  }
  set perf(on: boolean) {
    this.showMetrics = on
    if (on) {
      this.lastGpu = -Infinity
      // A HUD toggle on a paused software device must not enqueue another
      // full terrain frame. Sample on the next real draw instead.
      if (this.renderer.device.software) this.refresh()
      else this.invalidate()
    }
  }
  fps = 0
  generation = 0
  stats = { submitMs: 0, calls: 0, triangles: 0, textures: 0, geometries: 0 }
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly renderer: ThreeRenderer,
    readonly refresh: () => void,
  ) {
    this.engine = new Runtime(renderer, generate)
    canvas.classList.toggle('gate', launch.has('gate'))
    const options = { signal: this.abort.signal }
    renderer.geometryUpdates.addEventListener('update', this.invalidate, options)
    renderer.lost.addEventListener(
      'abort',
      () => {
        this.engine.clock.playing = false
        this.fps = 0
        this.keys.clear()
        cancelAnimationFrame(this.frame)
        this.refresh()
      },
      options,
    )
    const resize = () => {
      renderer.resize(canvas.clientWidth, canvas.clientHeight)
      this.invalidate()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    options.signal.addEventListener('abort', () => observer.disconnect())
    resize()
    window.addEventListener('keydown', this.keydown, options)
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), options)
    window.addEventListener('blur', () => this.keys.clear(), options)
    document.addEventListener(
      'visibilitychange',
      () => {
        this.last = performance.now()
      },
      options,
    )
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || !this.engine.world) return
        canvas.setPointerCapture(e.pointerId)
        canvas.focus()
      },
      options,
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (!canvas.hasPointerCapture(e.pointerId) || (!e.movementX && !e.movementY)) return
        this.engine.setFly(true)
        this.engine.manual?.look(e.movementX, e.movementY)
        this.invalidate()
      },
      options,
    )
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        this.engine.setFly(true)
        const fly = this.engine.manual
        if (fly) fly.fov = clamp(fly.fov + Math.sign(e.deltaY) * 2, 10, 110)
        this.invalidate()
      },
      { ...options, passive: false },
    )
    this.frame = requestAnimationFrame(this.tick)

    window.addEventListener('pagehide', () => this.dispose(), options)
  }
  protected onKey(_event: KeyboardEvent) {
    return false
  }
  protected entered(start: number) {
    this.generation = performance.now() - start
    this.gpuMs = null
    this.gpuPasses = []
    // Runtime.load has already submitted the first frame. A UI refresh
    // alone is enough until the next input, resize or playback tick.
    this.stats = this.renderer.stats
    this.dirty = false
    this.moving = false
    this.drawn = false
    this.samples.length = 0
    this.fps = 0
    this.last = performance.now()
  }
  get display() {
    return {
      width: this.canvas.clientWidth,
      height: this.canvas.clientHeight,
      dpr: window.devicePixelRatio || 1,
    }
  }
  get frameNumber() {
    return frameIndex(this.engine.clock.time)
  }
  get lastFrame() {
    return frameIndex(this.engine.clock.duration)
  }
  seekFrame(index: number) {
    this.seek(frameTime(index))
  }
  get pose() {
    const { world, clock, manual } = this.engine
    return world ? manual?.pose() ?? cameraAt(world.camera, clock.time) : undefined
  }
  private keydown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (!e.repeat && this.onKey(e)) e.preventDefault()
      return
    }
    if (e.target instanceof HTMLInputElement) {
      // Keep native keyboard semantics while allowing viewport shortcuts
      // after changing a slider or toggling an Inspector render pass.
      if (e.target.type === 'checkbox') {
        if (e.code === 'Space') return
      } else if (e.target.type !== 'range' || e.code.startsWith('Arrow')) return
    }
    if (e.target instanceof HTMLSelectElement && e.code !== 'Escape') return
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'].includes(e.code))
      this.keys.add(e.code)
    if (e.repeat && !e.code.startsWith('Arrow')) return
    switch (e.code) {
      case 'Space':
        e.preventDefault()
        this.togglePlayback()
        break
      case 'KeyT':
        this.toggleTerrain()
        break
      case 'KeyF':
        this.toggleFly()
        break
      case 'F8': {
        const list = this.diagnosticViews
        const next = list.indexOf(this.renderer.debugView) + (e.shiftKey ? -1 : 1)
        const view = list[(next + list.length) % list.length]
        this.inspect(view)
        this.toast(debugViews[view])
        e.preventDefault()
        break
      }
      case 'BracketLeft':
      case 'BracketRight':
        if (this.renderer.debugView !== 'depth') return
        this.inspect(
          'depth',
          Math.min(this.renderer.debugLevel, this.maxDepthLevel) + (e.code === 'BracketRight' ? 1 : -1),
        )
        this.toast('불투명 깊이 · ' + this.renderer.debugLevel + '단계')
        break
      case 'Backquote':
        this.perf = !this.perf
        break
      case 'Equal':
      case 'Minus':
        this.speed = clamp(this.speed * (e.code === 'Equal' ? 2 : 0.5), 1, 4000)
        this.toast(Number(this.speed.toFixed(2)) + ' m/s')
        break
      case 'KeyG':
        this.toggleGate()
        break
      case 'KeyP':
        void this.capture(e.shiftKey)
        break
      case 'KeyR':
        this.seek(0)
        break
      case 'ArrowLeft':
        this.seekFrame(Math.max(0, this.frameNumber - 1))
        break
      case 'ArrowRight':
        this.seekFrame(this.frameNumber + 1)
        break
      default:
        if (!this.onKey(e)) return
        e.preventDefault()
    }
    this.refresh()
  }
  protected pollInput?: () => void
  private tick = (now: number) => {
    if (this.renderer.lost.aborted) return
    this.pollInput?.()
    const dt = Math.max(0, (now - this.last) / 1000)
    this.last = Math.max(now, this.last)
    const { clock } = this.engine
    const axis = (a: string, b: string) =>
      Number(this.keys.has('Key' + a)) - Number(this.keys.has('Key' + b))
    const forward = axis('W', 'S'),
      right = axis('D', 'A'),
      up = axis('E', 'Q')
    const moving = !!(forward || right || up)
    if (moving) {
      this.engine.setFly(true)
      const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')
      this.engine.manual?.move(forward, right, up, this.speed * Math.min(0.12, dt) * (boost ? 4 : 1))
    }
    const running = clock.playing || moving
    if (this.dirty || running) {
      clock.advance(dt)
      if (this.engine.world) {
        this.draw()
        if (this.moving && running) {
          this.samples.push(now - this.lastDraw)
          if (this.samples.length > 40) this.samples.shift()
          this.fps = Math.round((1000 * this.samples.length) / this.samples.reduce((a, b) => a + b, 0))
        } else {
          this.samples = []
          this.fps = 0
        }
        this.lastDraw = now
        this.drawn = true
      }
      this.dirty = false
    }
    if (running) this.settleFrames = 0
    else if (this.drawn || this.moving) {
      if (this.settleFrames > 0) {
        this.settleFrames--
        this.dirty = true
      } else {
        const version = this.pending
        this.renderer
          .prepareStill()
          ?.then((changed) => {
            if (!changed || this.abort.signal.aborted || version !== this.pending) return
            // Submit the new batches, then their occlusion history and counters.
            this.settleFrames = 2
            this.invalidate()
          })
          .catch((e: Error) => {
            if (!this.abort.signal.aborted && version === this.pending) {
              this.error = e.message
              this.refresh()
            }
          })
      }
    }
    if (this.drawn && (!running || now - this.lastUI > 50 || !this.moving)) {
      this.lastUI = now
      this.drawn = false
      this.refresh()
    }
    if (!running && this.moving) {
      this.fps = 0
      this.refresh()
    }
    this.moving = running
    this.frame = requestAnimationFrame(this.tick)
  }
  private draw() {
    if (this.perf && this.renderer.timer.supported && performance.now() - this.lastGpu > 900) {
      this.lastGpu = performance.now()
      const current = this.pending
      const { timer, debugView, debugLevel } = this.renderer
      void timer
        .sample(() => this.engine.draw(), true)
        .then((ms) => {
          if (
            this.pending === current &&
            !this.abort.signal.aborted &&
            this.renderer.debugView === debugView &&
            this.renderer.debugLevel === debugLevel
          ) {
            this.gpuMs = ms
            this.gpuPasses = ms === null ? [] : passTimings(timer.window, timer.labels)
            this.refresh()
          }
        })
        .catch((e: Error) => {
          if (this.abort.signal.aborted && e.name === 'AbortError') return
          this.gpuMs = null
          this.gpuPasses = []
          console.warn('GPU 타이머', e.message)
        })
    } else this.engine.draw()
    this.stats = this.renderer.stats
  }
  invalidate = () => {
    this.dirty = true
    this.refresh()
  }
  get gate() {
    return this.canvas.classList.contains('gate')
  }
  toggleGate() {
    this.canvas.classList.toggle('gate')
    this.refresh()
  }
  async capture(high = false) {
    const w = this.engine.world
    if (!w || this.loading || this.capturing) return
    const frame = this.frameNumber
    this.capturing = true
    this.refresh()
    try {
      const pixels = await this.engine.capture({
        frame,
        quality: high ? 'reference' : 'preview',
        manual: true,
      })
      if (this.abort.signal.aborted) return
      const name = w.name + '-' + String(frame).padStart(5, '0') + (high ? '-reference' : '') + '.png'
      download(new Blob([pixels], { type: 'image/png' }), name)
      this.toast('PNG 캡처 · #' + frame + (high ? ' · 2592 × 1080' : ''))
    } catch (e) {
      this.error = (e as Error).message
    } finally {
      this.capturing = false
      this.refresh()
    }
  }
  toggleTerrain() {
    if (this.loading || !this.engine.setTerrainFollow(!this.following)) return
    this.invalidate()
    this.toast(this.following ? '지표 추적 · 1.70 m · Q/E 높이' : '자유 카메라')
  }
  toggleFly() {
    this.engine.setFly(!this.engine.manual)
    this.invalidate()
  }
  togglePlayback() {
    if (this.renderer.lost.aborted) return
    const clock = this.engine.clock
    if (clock.playing) clock.playing = false
    else {
      this.last = performance.now()
      clock.play()
    }
    this.invalidate()
  }
  seek(t: number) {
    this.engine.clock.playing = false
    this.engine.setFly(false)
    this.engine.clock.seek(t)
    this.invalidate()
  }
  toast(text: string) {
    this.notice = text
    this.refresh()
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      this.notice = ''
      this.refresh()
    }, 2100)
  }
  dispose() {
    if (this.abort.signal.aborted) return this.engine.dispose()
    this.pending++
    this.abort.abort()
    cancelAnimationFrame(this.frame)
    clearTimeout(this.timer)
    return this.engine.dispose()
  }
}
