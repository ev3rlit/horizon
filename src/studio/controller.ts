import { quality } from '../engine/policy'
import { Runtime } from '../engine/runtime'
import { clamp, evaluate } from '../engine/time'
import { parseWorld } from '../engine/world'
import { fps, setKey } from '../engine/shot'
import { ThreeRenderer, shaderUpdates } from '../three/renderer'
import { generate } from './worker'
import { download } from './download'
import { catalog } from './catalog'

let sources = catalog
const reload = new EventTarget()
if (import.meta.hot)
  import.meta.hot.accept('./catalog', (mod) => {
    if (mod) {
      sources = mod.catalog
      reload.dispatchEvent(new Event('update'))
    }
  })

export class Studio {
  readonly engine: Runtime
  private frame = 0
  private pending = 0
  private last = performance.now()
  private lastUI = 0
  private timer?: number
  private keys = new Set<string>()
  private abort = new AbortController()
  private dirty = true
  private files: Record<string, string> = {}
  private original = ''
  private drafts = new Map<string, { source: string; document: string }>()
  private samples: number[] = []
  private moving = false
  private lastDraw = 0
  private drawn = false
  speed = 180
  active = ''
  loading = true
  error = ''
  notice = ''
  focus = false
  inspector = false
  perf = false
  fps = 0
  generation = 0
  cpu = 0
  stats = { calls: 0, triangles: 0, textures: 0, geometries: 0 }
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly renderer: ThreeRenderer,
    readonly refresh: () => void,
  ) {
    this.engine = new Runtime(renderer, generate)
    const options = { signal: this.abort.signal }
    const resize = () => {
      renderer.resize(canvas.clientWidth, canvas.clientHeight)
      this.invalidate()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    options.signal.addEventListener('abort', () => observer.disconnect())
    resize()
    shaderUpdates.addEventListener(
      'update',
      () => {
        if (this.engine.world && !this.loading)
          void this.load(this.active, true, JSON.stringify(this.engine.world), 'Materials reloaded')
      },
      options,
    )
    reload.addEventListener(
      'update',
      () => {
        if (this.active in sources && (sources[this.active] !== this.original || this.error))
          void this.load(this.active, true)
        else this.refresh()
      },
      options,
    )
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
    void this.load(Object.keys(sources)[0])
  }
  get choices() {
    return Object.entries({ ...sources, ...this.files }).map(([id, src]) => {
      try {
        return { id, name: parseWorld(src).name }
      } catch {
        return { id, name: id + ' (invalid)' }
      }
    })
  }
  get pose() {
    const { world, clock, manual } = this.engine
    return world ? evaluate(world, clock.time, manual?.pose()).pose : undefined
  }
  private keydown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (
      e.target instanceof HTMLInputElement &&
      (e.target.type !== 'range' || e.code.startsWith('Arrow'))
    )
      return
    if (e.target instanceof HTMLSelectElement && e.code !== 'Escape') return
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'].includes(e.code))
      this.keys.add(e.code)
    if (e.repeat && !e.code.startsWith('Arrow')) return
    switch (e.code) {
      case 'Space':
        e.preventDefault()
        this.togglePlayback()
        break
      case 'KeyF':
        this.toggleFly()
        break
      case 'KeyH':
        this.focus = !this.focus
        break
      case 'Escape':
        this.focus = false
        break
      case 'KeyI':
        this.inspector = !this.inspector
        break
      case 'KeyP':
        this.capture()
        break
      case 'KeyR':
        this.seek(0)
        break
      case 'ArrowLeft':
        this.seek(this.engine.clock.time - 1 / fps)
        break
      case 'ArrowRight':
        this.seek(this.engine.clock.time + 1 / fps)
        break
      default:
        return
    }
    this.refresh()
  }
  private tick = (now: number) => {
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
    const start = performance.now()
    this.engine.draw()
    this.cpu = performance.now() - start
    this.stats = this.renderer.stats
  }
  invalidate = () => {
    this.dirty = true
    this.refresh()
  }
  setQuality(mode: 'draft' | 'full') {
    if (this.engine.world)
      void this.load(this.active, true, JSON.stringify(quality(this.engine.world, mode)))
  }
  async load(id: string, preserve = false, override?: string, message = 'Quality changed') {
    const file = this.files[id] ?? sources[id]
    const draft = this.drafts.get(id)
    const resume = id !== this.active && draft?.source === file
    const source = override ?? (resume ? draft.document : file)
    const previous = this.engine.world,
      previousId = this.active,
      original = this.original
    const version = ++this.pending
    this.loading = true
    this.error = ''
    this.refresh()
    const start = performance.now()
    try {
      if (await this.engine.load(source, preserve)) {
        if (previous && id !== previousId) {
          this.drafts.set(previousId, { source: original, document: JSON.stringify(previous) })
        }
        this.drafts.delete(id)
        this.active = id
        if (!override) this.original = file
        this.generation = performance.now() - start
        this.last = performance.now()
        if (preserve) this.toast(override ? message : 'World reloaded')
      }
    } catch (e) {
      this.error = (e as Error).message
    } finally {
      if (version === this.pending) {
        this.loading = false
        this.invalidate()
      }
    }
  }
  async importFile(file: File) {
    try {
      if (file.size > 1024 * 1024) throw new Error('World JSON must be smaller than 1 MiB.')
      const text = await file.text()
      parseWorld(text)
      const id = 'local/' + file.name
      this.drafts.delete(id)
      this.files[id] = text
      await this.load(id)
    } catch (e) {
      this.error = (e as Error).message
      this.refresh()
    }
  }
  exportWorld() {
    const w = this.engine.world
    if (w)
      download(
        new Blob([JSON.stringify(w, null, 2) + '\n'], { type: 'application/json' }),
        w.name + '.json',
      )
  }
  capture() {
    const w = this.engine.world
    if (!w) return
    this.draw()
    const name =
      w.name + '-' + String(Math.round(this.engine.clock.time * fps)).padStart(5, '0') + '.png'
    this.canvas.toBlob((blob) => {
      if (blob) {
        download(blob, name)
        this.toast('Frame captured')
      } else {
        this.error = 'Frame capture failed'
        this.refresh()
      }
    })
  }
  setKey() {
    const { world, clock } = this.engine
    if (!world || !this.pose) return
    try {
      const t = setKey(world.camera, clock.time, this.pose)
      this.seek(t)
      this.toast('Camera key saved')
    } catch (e) {
      this.error = (e as Error).message
      this.refresh()
    }
  }
  toggleFly() {
    this.engine.setFly(!this.engine.manual)
    this.invalidate()
  }
  togglePlayback() {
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
    this.pending++
    this.abort.abort()
    cancelAnimationFrame(this.frame)
    clearTimeout(this.timer)
    this.engine.dispose()
  }
}
