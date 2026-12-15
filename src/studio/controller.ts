import { History, type Direction } from './history'
import { Viewport } from '../host/viewport'
import { quality } from '../engine/policy'
import { desktop, initialView, launch, readFile, type SourceFile } from '../host/platform'
import type { StartView } from '../engine/runtime'
import { parseWorld, serializeWorld, type World } from '../engine/world'
import { setKey } from '../engine/shot'
import { ThreeRenderer, shaderUpdates } from '../three/renderer'
import { download } from '../host/download'
import { catalog } from '../host/catalog'
import { generate } from '../host/worker'
import { type Draft, rebaseDraft } from './drafts'

interface LoadOptions {
  view?: StartView
  fitSurvey?: boolean
  preserve?: boolean
  override?: string
  imported?: string
  message?: string
}

let sources = catalog
const reload = new EventTarget()
if (import.meta.hot)
  import.meta.hot.accept('../host/catalog', (mod) => {
    if (mod) {
      const before = sources
      sources = mod.catalog
      reload.dispatchEvent(new CustomEvent('update', { detail: before }))
    }
  })

export class Studio extends Viewport {
  private files: Record<string, string> = {}
  private original = ''
  private drafts = new Map<string, Draft>()
  private requested = ''
  tool?: 'map' | 'guide'
  toggleTool(tool?: 'map' | 'guide') {
    this.tool = this.tool === tool ? undefined : tool
    this.refresh()
  }
  focus = false
  inspector = false

  constructor(canvas: HTMLCanvasElement, renderer: ThreeRenderer, refresh: () => void) {
    super(canvas, renderer, refresh)
    const options = { signal: this.abort.signal }
    window.addEventListener('dragover', (e) => e.preventDefault(), options)
    window.addEventListener(
      'drop',
      (e) => {
        e.preventDefault()
        const file = e.dataTransfer?.files[0]
        if (file) void this.importFile(file)
      },
      options,
    )
    let down: [number, number] | undefined
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        down = e.button === 0 ? [e.clientX, e.clientY] : undefined
      },
      options,
    )
    canvas.addEventListener(
      'pointerup',
      (e) => {
        if (
          !down ||
          this.loading ||
          this.focus ||
          Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 3
        )
          return
        down = undefined
        const bounds = canvas.getBoundingClientRect()
        const id = this.engine.pick(
          (2 * (e.clientX - bounds.x)) / bounds.width - 1,
          1 - (2 * (e.clientY - bounds.y)) / bounds.height,
        )
        if (id) this.select(id)
      },
      options,
    )
    window.addEventListener('pointerup', () => this.history.endGroup(), options)
    this.abort.signal.addEventListener('abort', () => clearTimeout(this.delay))
    shaderUpdates.addEventListener(
      'update',
      () => {
        this.shadersChanged = true
        void this.applyShaders()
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
    void this.start()
  }
  private shadersChanged = false
  private checkingShaders = false
  // A second save while generating a world or compiling a candidate should
  // apply the latest module once the current operation has settled.
  private async applyShaders() {
    if (
      !this.shadersChanged ||
      this.checkingShaders ||
      this.loading ||
      !this.engine.world ||
      this.abort.signal.aborted
    )
      return
    this.checkingShaders = true
    try {
      await this.flush()
      const world = this.engine.world
      if (!world || this.loading || this.abort.signal.aborted) return
      this.shadersChanged = false
      this.renderer.stageShaders()
      await this.load(this.active, {
        preserve: true,
        override: JSON.stringify(world),
        message: '셰이더 반영 완료',
      })
    } finally {
      this.renderer.cancelShaders()
      this.checkingShaders = false
      if (this.shadersChanged) void this.applyShaders()
    }
  }
  private async start() {
    try {
      const file = await desktop?.startupWorld()
      if (this.abort.signal.aborted) return
      const first = launch.get('world') ?? Object.keys(sources)[0]
      const view = initialView()
      if (file) await this.load('local/' + file.name, { imported: file.text, view })
      else if (first && Object.hasOwn(sources, first)) await this.load(first, { view })
      else throw new Error('월드를 선택하거나 JSON을 열어 주세요.')
    } catch (e) {
      this.loading = false
      this.error = (e as Error).message
      this.refresh()
    }
  }
  get choices() {
    return Object.entries({ ...sources, ...this.files }).map(([id, src]) => {
      try {
        return { id, name: parseWorld(src).name }
      } catch {
        return { id, name: id + ' (오류)' }
      }
    })
  }
  protected override onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.altKey) return false
      if (e.code === 'KeyZ' || e.code === 'KeyY') {
        if (e.target instanceof HTMLInputElement && ['text', 'number'].includes(e.target.type))
          return false
        void this.travel(e.shiftKey || e.code === 'KeyY' ? 'redo' : 'undo')
        return true
      }
      if (e.code === 'KeyO' && desktop) {
        void this.importSource(desktop.openWorld())
        return true
      }
      if (e.code === 'KeyS') {
        // Commit a number still being edited before serializing the draft.
        if (e.target instanceof HTMLInputElement && e.target.type === 'number') {
          if (!e.target.reportValidity()) return true
          e.target.blur()
        }
        void this.saveAs()
        return true
      }
      return false
    }
    switch (e.code) {
      case 'KeyM':
        this.focus = false
        this.toggleTool('map')
        break
      case 'KeyB':
        this.addBookmark()
        this.panel = 'camera'
        this.inspector = true
        break
      case 'KeyJ':
        this.focus = false
        this.engine.clock.playing = false
        const frame = document.querySelector<HTMLInputElement>('#frame-number')
        if (frame) frame.select()
        else
          window.requestAnimationFrame(() =>
            document.querySelector<HTMLInputElement>('#frame-number')?.select(),
          )
        break
      case 'KeyH':
        this.focus = !this.focus
        break
      case 'Escape':
        this.tool = undefined
        this.focus = false
        break
      case 'KeyI':
        this.inspector = !this.inspector
        break
      default:
        return false
    }
    return true
  }
  readonly history = new History()
  panel: 'environment' | 'generation' | 'camera' = 'environment'
  selection = ''
  private draftEdit?: { document: World; group: string }
  private delay?: number
  private applying?: Promise<boolean>
  private staging?: World
  // Keep the numeric controls alive across same-document generation.
  // A world switch, history traversal or new shader still locks the form.
  get acceptsEdits() {
    return !this.loading || (this.staging !== undefined && this.panel === 'generation')
  }
  get document() {
    return this.draftEdit?.document ?? this.staging ?? this.engine.world
  }
  get objects() {
    const w = this.document
    return w ? [...w.architecture.features, ...(w.rocks ?? []), ...(w.meadows ?? [])] : []
  }
  private resolveSelection() {
    if (!this.objects.some((f) => f.id === this.selection)) this.selection = this.objects[0]?.id ?? ''
  }
  select(id: string) {
    if (!this.objects.some((f) => f.id === id)) return
    this.selection = id
    this.panel = 'generation'
    this.inspector = true
    this.refresh()
  }
  change(mutate: (draft: World) => void, group = '', deferred = false) {
    if (!this.acceptsEdits || !this.document || this.renderer.lost.aborted) return
    try {
      const doc = structuredClone(this.document)
      mutate(doc)
      const next = parseWorld(JSON.stringify(doc))
      if (JSON.stringify(next) === JSON.stringify(this.document)) return
      clearTimeout(this.delay)
      this.draftEdit = { document: next, group }
      if (deferred) {
        this.delay = window.setTimeout(() => void this.flush(), 180)
        this.refresh()
      } else void this.flush()
    } catch (e) {
      this.error = (e as Error).message
      this.refresh()
    }
  }
  private async flush(): Promise<boolean> {
    clearTimeout(this.delay)
    let ok = !this.loading
    // Only one install may own the renderer at a time. An intervening
    // edit starts from the staging document, and becomes the next draft.
    // Save, capture and history wait for the entire chain.
    while (this.applying || this.draftEdit) {
      if (!this.applying) {
        clearTimeout(this.delay)
        const draft = this.draftEdit!
        this.draftEdit = undefined
        this.staging = draft.document
        this.applying = this.install(JSON.stringify(draft.document), draft.group).finally(() => {
          this.staging = undefined
          this.applying = undefined
          // install already refreshes a successful edit. Restore committed
          // fields on failure after the rejected staging document is gone.
          if (this.error) this.refresh()
        })
      }
      ok = await this.applying
    }
    return ok && !this.loading
  }
  private async install(source: string, group: string, direction?: Direction) {
    const before = this.engine.world
    if (!before || this.abort.signal.aborted || this.renderer.lost.aborted) return false
    try {
      const live = this.engine.update(source)
      if (!live) {
        if (
          !(await this.load(this.active, {
            preserve: true,
            override: source,
            message: '월드 변경 적용',
          }))
        )
          return false
      }
      if (direction) this.history.commit(direction, before)
      else this.history.remember(before, group)
      this.resolveSelection()
      if (live) this.invalidate()
      else this.refresh()
      return true
    } catch (e) {
      this.error = (e as Error).message
      this.refresh()
      return false
    }
  }
  async travel(direction: Direction) {
    if (!(await this.flush())) return
    const next = this.history.peek(direction)
    if (!next) return
    if (await this.install(next, '', direction)) {
      this.toast(direction === 'undo' ? '실행 취소' : '다시 실행')
    }
  }
  async mountain(mode: 'next' | 'survey') {
    if (!(await this.flush()) || this.loading) return
    const before = this.engine.world
    if (!before?.terrain.elevation?.piedmont) return
    const next = structuredClone(before)
    const e = next.terrain.elevation!
    if (mode === 'next') next.seed = (next.seed + 1) >>> 0
    else {
      e.piedmont!.deformation = e.piedmont!.erosion = e.incision = e.dunes!.height = 0
      e.ridgeDetail = 1
      next.terrain.relief = 1600
    }
    await this.fitTerrain(before, next, mode === 'next' ? '시드 ' + next.seed : '실측 기복')
  }
  async arrangeLedges(reset = false) {
    if (!(await this.flush()) || this.loading) return
    const before = this.engine.world
    if (!before?.terrain.ledges) return
    const next = structuredClone(before)
    const region = next.terrain.ledges!
    if (reset) delete region.seed
    else region.seed = ((region.seed ?? next.seed) + 1) >>> 0
    await this.fitTerrain(before, next, '암벽 배치 ' + (region.seed ?? next.seed))
  }
  private async fitTerrain(before: World, next: World, label: string) {
    const override = JSON.stringify(next)
    if (override === JSON.stringify(before)) return
    if (
      await this.load(this.active, {
        preserve: true,
        fitSurvey: true,
        override,
        message: label + ' · 촬영 높이 맞춤',
      })
    ) {
      this.history.remember(before)
      this.refresh()
    }
  }
  setQuality(mode: Parameters<typeof quality>[1]) {
    this.change((w) => {
      w.render = quality(w, mode).render
    })
  }
  setLens(value: number) {
    const fly = this.engine.manual
    if (fly) {
      fly.fov = value
      this.invalidate()
      return
    }
    if (!this.engine.world) return
    const frame = this.frameNumber
    this.seekFrame(frame)
    const p = this.engine.frameAt(frame).pose
    this.change((w) => {
      setKey(w.camera, this.engine.clock.time, { ...p, fov: value })
    }, 'camera.fov')
  }
  setKey() {
    if (this.loading || !this.engine.world || !this.pose) return
    const doc = structuredClone(this.engine.world)
    try {
      const time = setKey(doc.camera, this.engine.clock.time, this.pose)
      this.change((w) => {
        w.camera = doc.camera
      })
      this.seek(time)
      this.toast('카메라 키 저장')
    } catch (e) {
      this.error = (e as Error).message
      this.refresh()
    }
  }
  addBookmark(reference?: string) {
    if (!this.engine.world || this.loading) return
    const frame = this.frameNumber
    const pose = this.engine.manual?.pose() ?? this.engine.frameAt(frame).pose
    this.change((w) => {
      const entries = (w.bookmarks ??= [])
      let index = 1
      const taken = new Set(
        [...this.objects, ...(w.terrain.elevation?.outcrops ?? []), ...entries].map((a) => a.id),
      )
      while (taken.has('view-' + index)) index++
      const label = reference ? reference.toUpperCase() + ' · ' + index : '시점 ' + index
      entries.push({ ...pose, id: 'view-' + index, label, frame, reference })
    })
  }
  recall(id: string) {
    if (this.engine.recall(id)) this.invalidate()
  }
  deleteBookmark(id: string) {
    this.change((w) => {
      w.bookmarks = w.bookmarks?.filter((entry) => entry.id !== id)
    })
  }
  async load(id: string, options: LoadOptions = {}): Promise<boolean> {
    if (this.renderer.lost.aborted) return false
    if (!options.override && (this.draftEdit || this.applying) && !(await this.flush())) return false
    if (this.abort.signal.aborted) return false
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
        loaded = await this.engine.load(
          source,
          options.fitSurvey ? { fitSurvey: true } : (options.view ?? preserve),
        )
      } catch (error) {
        if (!draft || previousId === id || imported !== undefined || version !== this.pending)
          throw error
        // An inactive source may have broken while we were editing another
        // world. Allow access to its previous working copy for export.
        loaded = await this.engine.load(JSON.stringify(draft.document))
        base = draft.source
        warning = '마지막 정상 편집본을 열었습니다. ' + (error as Error).message
      }
      if (loaded && version === this.pending) {
        if (previous && id !== previousId) {
          this.drafts.set(previousId, { source: original, document: previous })
        }
        if (imported !== undefined) this.files[id] = imported
        this.drafts.delete(id)
        this.active = id
        if (override === undefined) {
          this.original = base
          this.history.clear()
        }
        if (id !== previousId) this.selection = ''
        this.resolveSelection()
        this.entered(start)
        if (
          this.renderer.sandInspection &&
          (id !== previousId ||
            !this.document?.terrain.elevation?.dunes?.transport ||
            (this.renderer.sandInspection === 'bed' && !this.engine.terrain?.sand) ||
            (['materials', 'sediment', 'relief'].includes(this.renderer.sandInspection) &&
              !this.engine.terrain?.piedmont))
        ) {
          this.renderer.sandInspection = false
          this.invalidate()
        }
        if (warning) this.error = warning
        else if (conflicts.length)
          this.error =
            '동시 변경으로 Studio 값을 유지했습니다. ' +
            conflicts.join(', ') +
            '. 보존하려면 월드를 저장하세요. 원본 다시 읽기로 편집을 버릴 수 있습니다.'
        else if (preserve) this.toast(message ?? '월드 다시 읽기 완료')
        return true
      }
    } catch (e) {
      if (version === this.pending) this.error = (e as Error).message
    } finally {
      if (version === this.pending) {
        this.loading = false
        this.refresh()
        if (this.shadersChanged) void this.applyShaders()
      }
    }
    return false
  }
  async importFile(file: File) {
    return this.importSource(readFile(file))
  }
  async importSource(request: Promise<SourceFile | null>) {
    try {
      const data = await request
      if (data && !this.abort.signal.aborted)
        await this.load('local/' + data.name, { imported: data.text })
    } catch (e) {
      this.error = (e as Error).message
      this.refresh()
    }
  }
  private stillJob?: AbortController
  traceProgress = ''
  stopTrace() {
    this.stillJob?.abort()
  }
  async captureLighting(high: boolean) {
    if (!(await this.flush()) || this.capturing || !this.engine.world) return
    const world = structuredClone(this.engine.world)
    const index = this.frameNumber
    const frame = this.engine.frameAt(index)
    frame.pose = this.engine.manual?.pose() ?? frame.pose
    const job = new AbortController()
    const signal = AbortSignal.any([job.signal, this.abort.signal])
    this.stillJob = job
    this.capturing = true
    this.traceProgress = '지형 준비'
    this.refresh()
    try {
      const [{ renderStill }, data] = await Promise.all([
        import('../three/trace/still'),
        generate(world, signal),
      ])
      const options = high
        ? { width: 2592, height: 1080, samples: 96 }
        : { width: 1440, height: 600, samples: 32 }
      const { pixels } = await renderStill(world, data, frame, {
        ...options,
        bounces: 2,
        signal,
        progress: (step, fraction) => {
          this.traceProgress = step + (fraction ? ' · ' + Math.round(fraction * 100) + '%' : '')
          this.refresh()
        },
      })
      signal.throwIfAborted()
      const name =
        world.name + '-' + String(index).padStart(5, '0') + '-path-' + options.samples + 'spp.png'
      download(new Blob([pixels], { type: 'image/png' }), name)
      this.toast('경로 추적 PNG · #' + index + ' · ' + options.width + ' × ' + options.height)
    } catch (e) {
      if (!signal.aborted) this.error = (e as Error).message
      else if (!this.abort.signal.aborted) this.toast('경로 추적 취소')
    } finally {
      this.stillJob = undefined
      this.traceProgress = ''
      this.capturing = false
      if (!this.abort.signal.aborted) this.refresh()
    }
  }
  override async capture(high = false) {
    if (await this.flush()) await super.capture(high)
  }
  async saveAs() {
    if (!this.renderer.lost.aborted && !(await this.flush())) return
    const w = this.engine.world
    if (!w) return
    if (!desktop) return this.exportWorld()
    try {
      if (await desktop.saveWorld(w.name, serializeWorld(w))) this.toast('월드 저장 완료')
    } catch (e) {
      this.error = (e as Error).message
      this.refresh()
    }
  }
  async exportWorld() {
    if (!this.renderer.lost.aborted && !(await this.flush())) return
    const w = this.engine.world
    if (w) download(new Blob([serializeWorld(w)], { type: 'application/json' }), w.name + '.json')
  }
}
