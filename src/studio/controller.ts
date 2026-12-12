import { quality } from '../engine/policy'
import { Runtime } from '../engine/runtime'
import { clamp, evaluate } from '../engine/time'
import { parseWorld } from '../engine/world'
import { fps, setKey } from '../engine/shot'
import { ThreeRenderer, shaderUpdates } from '../three/renderer'
import { generate } from './worker'
import { download } from './download'
import { catalog } from './catalog'
import { type Draft, rebaseDraft } from './drafts'

interface LoadOptions {
  preserve?: boolean
  override?: string
  imported?: string
  message?: string
}

let sources = catalog
const reload = new EventTarget()
if (import.meta.hot)
  import.meta.hot.accept('./catalog', (mod) => {
    if (mod) {
      const before = sources
      sources = mod.catalog
      reload.dispatchEvent(new CustomEvent('update', { detail: before }))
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
  private drafts = new Map<string, Draft>()
  private requested = ''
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
  stats = { submitMs: 0, calls: 0, triangles: 0, textures: 0, geometries: 0 }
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
        if (this.engine.world && !this.loading) {
          void this.load(this.active, {
            preserve: true,
            override: JSON.stringify(this.engine.world),
            message: 'Materials reloaded',
          })
        }
      },
      options,
    )
    reload.addEventListener(
      'update',
      (event) => {
        const before = (event as CustomEvent<typeof sources>).detail
        let id = this.loading || !this.active ? this.requested : this.active
        if (!this.active && !Object.hasOwn(sources, id)) id = Object.keys(sources)[0]
        if (Object.hasOwn(sources, id) && sources[id] !== before[id])
          void this.load(id, { preserve: id === this.active })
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
    const first = Object.keys(sources)[0]
    if (first) void this.load(first)
    else this.loading = false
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
    this.engine.draw()
    this.stats = this.renderer.stats
  }
  invalidate = () => {
    this.dirty = true
    this.refresh()
  }
  setQuality(mode: 'draft' | 'full') {
    if (this.engine.world)
      void this.load(this.active, {
        preserve: true,
        override: JSON.stringify(quality(this.engine.world, mode)),
        message: 'Quality changed',
      })
  }
  async load(id: string, options: LoadOptions = {}) {
    const { preserve = false, override, imported, message } = options
    const file = imported ?? this.files[id] ?? sources[id]
    const previous = this.engine.world,
      previousId = this.active,
      original = this.original
    // Opening the active file explicitly ("Reload source") resets edits.
    // HMR and returning to a world instead carry them onto the new source.
    let draft = this.drafts.get(id)
    if (previousId === id && preserve && previous) draft = { source: original, document: previous }
    const version = ++this.pending
    this.requested = id
    this.loading = true
    this.notice = ''
    this.error = ''
    this.refresh()
    const start = performance.now()
    try {
      let base = file
      let source = override ?? file
      let conflicts: string[] = []
      let warning = ''
      if (draft && override === undefined && imported === undefined) {
        if (draft.source === file) source = JSON.stringify(draft.document)
        else {
          try {
            const merged = rebaseDraft(draft, file)
            source = JSON.stringify(merged.world)
            conflicts = merged.conflicts
          } catch {
            // Submit the unmodified file for normal Runtime validation and
            // cancellation of any older generation already in flight.
          }
        }
      }
      let loaded: boolean
      try {
        loaded = await this.engine.load(source, preserve)
      } catch (error) {
        if (!draft || previousId === id || imported !== undefined || version !== this.pending)
          throw error
        // An inactive source may have broken while we were editing another
        // world. Allow access to its previous working copy for export.
        loaded = await this.engine.load(JSON.stringify(draft.document))
        base = draft.source
        warning = 'Showing the last valid draft. ' + (error as Error).message
      }
      if (loaded && version === this.pending) {
        if (previous && id !== previousId) {
          this.drafts.set(previousId, { source: original, document: previous })
        }
        if (imported !== undefined) this.files[id] = imported
        this.drafts.delete(id)
        this.active = id
        if (override === undefined) this.original = base
        this.generation = performance.now() - start
        // Runtime.load has already submitted the first frame. A UI refresh
        // alone is enough until the next input, resize or playback tick.
        this.stats = this.renderer.stats
        this.dirty = false
        this.moving = false
        this.drawn = false
        this.samples.length = 0
        this.fps = 0
        this.last = performance.now()
        if (warning) this.error = warning
        else if (conflicts.length)
          this.error =
            'Source conflict. Kept Studio edits to ' +
            conflicts.join(', ') +
            '. Export world to save them or Reload source to discard edits.'
        else if (preserve) this.toast(message ?? 'World reloaded')
      }
    } catch (e) {
      if (version === this.pending) this.error = (e as Error).message
    } finally {
      if (version === this.pending) {
        this.loading = false
        this.refresh()
      }
    }
  }
  async importFile(file: File) {
    try {
      if (file.size > 1024 * 1024) throw new Error('World JSON must be smaller than 1 MiB.')
      const text = await file.text()
      parseWorld(text)
      const id = 'local/' + file.name
      await this.load(id, { imported: text })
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
    if (this.loading || !world || !this.pose) return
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
