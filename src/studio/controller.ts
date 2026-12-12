import { Viewport } from '../host/viewport'
import { quality } from '../engine/policy'
import { desktop, initialFrame, launch, readFile, type SourceFile } from '../host/platform'
import { parseWorld, serializeWorld } from '../engine/world'
import { setKey } from '../engine/shot'
import { ThreeRenderer, shaderUpdates } from '../three/renderer'
import { download } from '../host/download'
import { catalog } from '../host/catalog'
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
  focus = false
  inspector = false

  constructor(canvas: HTMLCanvasElement, renderer: ThreeRenderer, refresh: () => void) {
    super(canvas, renderer, refresh)
    const options = { signal: this.abort.signal }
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
    void this.start()
  }
  private async start() {
    try {
      const file = await desktop?.startupWorld()
      if (this.abort.signal.aborted) return
      const first = launch.get('world') ?? Object.keys(sources)[0]
      if (file) await this.load('local/' + file.name, { imported: file.text })
      else if (first && Object.hasOwn(sources, first)) await this.load(first)
      else throw new Error('월드를 선택하거나 JSON을 열어 주세요.')
      if (this.engine.world && launch.has('frame')) this.seekFrame(initialFrame())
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
        return { id, name: id + ' (invalid)' }
      }
    })
  }
  protected override onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.altKey) return false
      if (e.code === 'KeyO' && desktop) {
        void this.importSource(desktop.openWorld())
        return true
      }
      if (e.code === 'KeyS') {
        void this.saveAs()
        return true
      }
      return false
    }
    switch (e.code) {
      case 'KeyH':
        this.focus = !this.focus
        break
      case 'Escape':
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
        this.entered(start)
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
  async saveAs() {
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
  exportWorld() {
    const w = this.engine.world
    if (w) download(new Blob([serializeWorld(w)], { type: 'application/json' }), w.name + '.json')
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
}
