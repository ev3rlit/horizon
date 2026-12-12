import { Viewport } from '../host/viewport'
import { catalog } from '../host/catalog'
import { desktop, initialFrame, launch, readFile, shortcut, type SourceFile } from '../host/platform'
import { metrics } from '../host/metrics'
import { ThreeRenderer } from '../three/renderer'
import { timecode } from '../engine/shot'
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
  private files = new Map(Object.entries(catalog))
  async start() {
    const options = { signal: this.abort.signal }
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
      const source = text ?? this.files.get(id)
      if (source === undefined) throw new Error('목록에 없는 월드입니다. ' + id)
      if (await this.engine.load(source)) {
        this.entered(start)
        this.active = id
        this.mark = -1
        if (text !== undefined) this.files.set(id, text)
        if (startup) {
          if (launch.has('bookmark')) {
            const id = launch.get('bookmark')!
            if (!this.engine.recall(id)) throw new Error('북마크를 찾을 수 없습니다.')
            this.mark = this.engine.world!.bookmarks!.findIndex((m) => m.id === id)
            this.invalidate()
          } else if (launch.has('frame')) this.seekFrame(initialFrame())
          else if (!launch.has('paused')) this.togglePlayback()
        }
        this.toast(
          this.engine.world!.name +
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
        frame.max = String(Math.floor(24 * this.engine.clock.duration))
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
  document.title = 'Astra Player' + (w ? ' · ' + w.name : '')
  hud.hidden = !p.perf
  if (p.perf)
    hud.textContent = [
      w?.name + '   ' + timecode(p.engine.clock.time) + '   #' + p.frameNumber,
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
