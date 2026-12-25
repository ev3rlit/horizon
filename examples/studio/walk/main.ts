import source from '../worlds/09-matterhorn.json?raw'
import { launch } from '../host/platform'
import { Viewport } from '../host/viewport'
import { ThreeRenderer } from '../../../src/three/renderer'
import './walk.css'

const canvas = document.querySelector('canvas')!
const status = document.querySelector<HTMLOutputElement>('#status')!
const info = document.querySelector<HTMLOutputElement>('#info')!
const help = document.querySelector('details')!
const views = ['pass', 'bank', 'north', 'overlook', 'bay', 'saddle', 'bend', 'sound', 'glacier', 'crown']

class Walk extends Viewport {
  private index = 0
  async start() {
    const start = performance.now()
    if (!(await this.engine.load(source, { bookmark: views[0] }))) return
    this.entered(start)
    this.loading = false
    this.engine.setTerrainFollow(true)
    this.togglePlayback()
    canvas.focus()
    const hide = () => {
      help.open = false
    }
    canvas.addEventListener('pointerdown', hide, { signal: this.abort.signal })
    window.addEventListener(
      'keydown',
      (event) => {
        if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Escape'].includes(event.code)) hide()
      },
      { signal: this.abort.signal },
    )
  }
  protected override onKey(e: KeyboardEvent) {
    if (this.loading || e.ctrlKey || e.altKey || e.metaKey) return false
    if (e.code === 'KeyI') {
      this.perf = !this.perf
      return true
    }
    if (e.code !== 'KeyB' && e.code !== 'Home') return false
    const step = e.shiftKey ? -1 : 1
    this.index = e.code === 'Home' ? 0 : (this.index + step + views.length) % views.length
    const id = views[this.index]
    const playing = this.engine.clock.playing
    const walking = this.following || e.code === 'Home'
    if (this.engine.recall(id)) {
      this.engine.setTerrainFollow(walking)
      if (playing) this.engine.clock.play()
      this.invalidate()
      this.toast(this.engine.world!.bookmarks!.find((mark) => mark.id === id)!.label)
    }
    return true
  }
}
let walk: Walk | undefined
function refresh() {
  if (!walk || walk.loading) return
  status.textContent = walk.error || walk.notice
  info.hidden = !walk.perf
  if (walk.perf) {
    const { eye } = walk.pose!
    info.textContent = [
      walk.renderer.device.api,
      walk.fps + ' FPS',
      walk.following ? '걷기' : '비행',
      eye.map((v) => v.toFixed(2)).join(', '),
    ].join(' · ')
  }
}
try {
  const renderer = await ThreeRenderer.create(canvas, launch.has('gl'), true)
  walk = new Walk(canvas, renderer, refresh)
  await walk.start()
} catch (error) {
  status.textContent = '월드를 열 수 없습니다. ' + (error as Error).message
}
