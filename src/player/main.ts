import { Viewport } from '../host/viewport'
import { romsdalenScans, surveyViews } from '../host/geology'
import { catalog } from '../host/catalog'
import { desktop, initialView, launch, readFile, shortcut, type SourceFile } from '../host/platform'
import { metrics } from '../host/metrics'
import { ThreeRenderer } from '../three/renderer'
import { timecode } from '../engine/shot'
import { Ambience } from './ambience'
import { soundField } from './sound-field'
import type { World } from '../engine/world'
import { layerWorld, nextLayer, strata, type Layer } from './vegetation'
import './player.css'

const canvas = document.querySelector('canvas')!
const hud = document.querySelector('output')!
const notice = document.querySelector('#notice')!
const error = document.querySelector<HTMLElement>('#error')!
const form = document.querySelector('form')!
const frame = form.querySelector('input')!
const file = document.querySelector<HTMLInputElement>('#open')!

class Player extends Viewport {
  private mark = -1
  private original?: World
  private sound?: Ambience
  get soundLabel() {
    return this.original ? (this.sound ? '환경음 켜짐' : '환경음 꺼짐') + ' · M' : ''
  }
  private mute() {
    this.sound?.close()
    this.sound = undefined
  }
  private async listen() {
    if (this.loading) return
    if (this.sound) {
      this.mute()
      return this.toast('환경음 꺼짐')
    }
    if (!this.original) return this.toast('고산 초지 월드에서 환경음을 켤 수 있습니다.')
    let session: Ambience | undefined
    try {
      session = new Ambience((failure) => {
        if (this.sound !== session) return
        this.sound = undefined
        this.toast('환경음을 재생할 수 없습니다. ' + failure.code)
      })
      this.sound = session
      this.toast('환경음 준비 중…')
      const landscape = this.original
      await session.start(!!landscape.water, () =>
        soundField(landscape, this.engine.terrain!, this.pose!, this.engine.clock.time),
      )
      if (this.sound === session)
        this.toast(landscape.water ? '바람과 물소리   ·   M 끄기' : '바람 소리   ·   M 끄기')
    } catch (e) {
      if (this.sound !== session) return
      this.mute()
      this.toast('환경음을 재생할 수 없습니다. ' + (e as Error).message)
    }
  }
  private layer?: Layer
  private lastLayer: Layer = strata[strata.length - 1]
  get vegetationLabel() {
    return this.original ? (this.layer?.label ?? '월드 원본') : ''
  }
  private gameUI?: ReturnType<typeof import('../game-ui/game-hud').attachUI>
  private files = new Map(Object.entries(catalog))
  async start() {
    const options = { signal: this.abort.signal }
    options.signal.addEventListener('abort', () => this.mute(), { once: true })
    file.addEventListener(
      'change',
      () => {
        const doc = file.files?.[0]
        if (doc) void this.importSource(readFile(doc))
        file.value = ''
      },
      options,
    )
    window.addEventListener('dragover', (e) => e.preventDefault(), options)
    window.addEventListener(
      'drop',
      (e) => {
        e.preventDefault()
        const doc = e.dataTransfer?.files[0]
        if (doc) void this.importSource(readFile(doc))
      },
      options,
    )
    form.addEventListener(
      'submit',
      (e) => {
        e.preventDefault()
        this.seekFrame(frame.valueAsNumber)
        form.hidden = true
        canvas.focus()
      },
      options,
    )
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.code === 'Escape') {
          form.hidden = true
          this.perf = false
          this.error = this.notice = ''
          canvas.focus()
          this.refresh()
        }
      },
      options,
    )
    if (launch.has('ui')) {
      const { attachUI } = launch.get('ui') === 'impact'
        ? await import('../game-ui/impact')
        : await import('../game-ui/game-hud')
      if (options.signal.aborted) return
      const ui = (this.gameUI = attachUI(this.canvas, this.engine, launch, (issue) => {
        this.error = issue.message ?? issue.cause?.message ?? issue.code
        this.refresh()
      }))
      this.pollInput = ui.poll
      options.signal.addEventListener('abort', () => {
        this.pollInput = undefined
        ui.dispose()
        this.gameUI = undefined
      }, { once: true })
    }
    const source = await desktop?.startupWorld()
    const id = launch.get('world') ?? this.files.keys().next().value
    if (!source && !id) throw new Error('월드 JSON을 끌어 놓으세요.')
    await this.open(source ? 'local/' + source.name : id!, source?.text, true)
  }
  private async importSource(request: Promise<SourceFile | null>) {
    try {
      const source = await request
      if (source) await this.open('local/' + source.name, source.text)
    } catch (e) {
      this.error = (e as Error).message
      this.refresh()
    }
  }
  private async open(id: string, text?: string, startup = false) {
    const start = performance.now()
    const version = ++this.pending
    this.error = this.notice = ''
    this.loading = true
    this.refresh()
    try {
      let source = text ?? this.files.get(id)
      if (source === undefined) throw new Error('목록에 없는 월드입니다. ' + id)
      const raster = launch.get('virtual')
      const valley = id === '08-romsdalen.json'
      const flow = valley && launch.has('river-flow')
      if (!text && (flow || (raster && (valley || id === '07-jungfrau.json')))) {
        const demo = JSON.parse(source)
        if (flow) demo.render.passes.riverFlow = true
        if (raster) {
          demo.render.rockPixelError ??= 1.4
          demo.render.virtualGeometry = { raster, debug: launch.has('clusters') }
          if (launch.has('terrain-pages')) demo.render.virtualGeometry.terrain = {}
          if (launch.has('micro')) demo.render.virtualGeometry.micro = {}
          if (launch.has('geology') && valley) {
            demo.render.virtualGeometry.scans = romsdalenScans()
            demo.bookmarks.push(...surveyViews)
          }
        }
        source = JSON.stringify(demo)
      }
      if (this.gameUI) source = this.gameUI.prepare(source, startup)
      const view = startup ? initialView() : undefined
      if (await this.engine.load(source, view)) {
        this.entered(start)
        this.mute()
        this.active = id
        const world = this.engine.world!
        this.original = world.terrain.elevation?.alpine?.turfDepth !== undefined ? world : undefined
        this.layer = undefined
        this.lastLayer = strata[strata.length - 1]
        this.mark = -1
        if (text !== undefined) this.files.set(id, text)
        if (startup) {
          if (view?.bookmark !== undefined)
            this.mark = this.engine.world!.bookmarks!.findIndex((m) => m.id === view.bookmark)
          else if (!view && !launch.has('paused')) this.togglePlayback()
        }
        this.toast(
          world.name +
            (this.original ? '   ·   V 식생 비교   ·   M 환경음' : '') +
            '   ·   N 다음 월드   ·   ' +
            shortcut +
            'O 열기   ·   I 진단   ·   J 프레임',
        )
      }
    } catch (e) {
      this.error = (e as Error).message
    } finally {
      if (version === this.pending) {
        this.loading = false
        this.refresh()
      }
    }
  }
  // Runtime.load(..., true) commits the new drawing only after a successful
  // trial. Preserve the free camera, ground following and exact transport time.
  private async compareVegetation(cycle: boolean) {
    if (this.loading || this.capturing) return
    const source = this.original
    if (!source) return this.toast('이 월드에는 이끼층이 없습니다.')
    const next = cycle ? nextLayer(this.layer) : this.layer ? undefined : this.lastLayer
    const version = ++this.pending
    const start = performance.now()
    this.loading = true
    this.error = this.notice = ''
    this.refresh()
    try {
      const world = next ? layerWorld(source, next) : source
      if (!(await this.engine.load(JSON.stringify(world), true)) || version !== this.pending) return
      this.entered(start)
      this.layer = next
      if (next) this.lastLayer = next
      this.toast(
        this.vegetationLabel +
          '   ·   V ' +
          (next ? '원본' : this.lastLayer.label) +
          '   ·   Shift+V 다음 단계',
      )
    } catch (e) {
      if (version === this.pending) this.error = (e as Error).message
    } finally {
      if (version === this.pending) {
        this.loading = false
        this.refresh()
      }
    }
  }
  protected override onKey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyO') {
        if (desktop) void this.importSource(desktop.openWorld())
        else file.click()
        return true
      }
      return false
    }
    const ids = [...this.files.keys()]
    switch (e.code) {
      case 'KeyN': {
        const offset = e.shiftKey ? -1 : 1
        if (ids.length)
          void this.open(ids[(ids.indexOf(this.active) + offset + ids.length) % ids.length])
        break
      }
      case 'KeyM':
        void this.listen()
        break
      case 'KeyV':
        void this.compareVegetation(e.shiftKey)
        break
      case 'KeyI':
        this.perf = !this.perf
        break
      case 'KeyH':
        this.perf = false
        this.notice = ''
        break
      case 'KeyJ':
        this.engine.clock.playing = false
        frame.value = String(this.frameNumber)
        frame.max = String(this.lastFrame)
        form.hidden = false
        frame.select()
        break
      case 'KeyB': {
        const marks = this.engine.world?.bookmarks
        if (!marks?.length) {
          this.toast('저장된 북마크가 없습니다.')
          break
        }
        this.mark = (this.mark + 1) % marks.length
        if (this.engine.recall(marks[this.mark].id)) {
          this.invalidate()
          this.toast(marks[this.mark].label)
        }
        break
      }
      default: {
        const i = Number(e.code.slice(5)) - 1
        if (!e.code.startsWith('Digit') || !ids[i]) return false
        void this.open(ids[i])
      }
    }
    return true
  }
}
let player: Player | undefined
function refresh() {
  const p = player
  if (!p) return
  const w = p.engine.world
  document.title = 'Everlight Player' + (w ? ' · ' + w.name : '')
  hud.hidden = !p.perf
  if (p.perf)
    hud.textContent = [
      w?.name + '   ' + timecode(p.engine.clock.time) + '   #' + p.frameNumber,
      ...(p.vegetationLabel ? ['식생 · ' + p.vegetationLabel] : []),
      ...(p.soundLabel ? [p.soundLabel] : []),
      ...metrics(p),
    ].join('\n')
  notice.textContent = p.loading ? '월드 준비 중…' : p.notice
  error.hidden = !p.error
  error.textContent = p.error
}
try {
  const renderer = await ThreeRenderer.create(canvas, launch.has('gl'), !launch.has('standardDepth'))
  player = new Player(canvas, renderer, refresh)
  await player.start()
} catch (e) {
  error.hidden = false
  error.textContent = 'Player를 시작할 수 없습니다. ' + (e as Error).message
}
