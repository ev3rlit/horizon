import { clamp, FlyCamera, type Frame } from '../../../../src/engine/time'
import type { Pose, World } from '../../../../src/engine/world'
import type { Stage } from '../../../../src/engine/runtime'
import type { Geometry } from '../../../../src/engine/compile'
import type { ThreeRenderer } from '../../../../src/three/renderer'
import type { Output } from './stage'
import { suspendContext } from './webgl'

export type ViewCallbacks = {
  invalidate: () => void
  visibility: (visible: boolean) => void
  pick: (x: number, y: number) => void
  play: () => void
  error: (error: unknown) => void
}
export function normalizedPoint(
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  x: number,
  y: number,
) {
  return [((x - rect.left) * 2) / rect.width - 1, 1 - ((y - rect.top) * 2) / rect.height] as const
}

export class View implements Output {
  readonly canvas = document.createElement('canvas')
  readonly abort = new AbortController()
  private keys = new Set<string>()
  private deviceEvents?: AbortController
  private restoreContext?: () => Promise<void>
  private observer?: ResizeObserver
  private intersection?: IntersectionObserver
  private down?: { x: number; y: number; dragging: boolean }
  camera?: FlyCamera
  pose?: Pose
  visible = true
  parked = false
  draws = 0
  listeners = 0
  renderer?: ThreeRenderer
  constructor(
    readonly id: string,
    readonly instance: number,
    private callbacks: ViewCallbacks,
  ) {
    this.canvas.setAttribute('aria-label', '3D 월드 · ' + id)
    this.canvas.tabIndex = 0
    this.canvas.className = 'scene'
  }
  // Input, camera and the DOM canvas persist across device eviction.
  async activate() {
    if (this.abort.signal.aborted) return false
    if (!this.renderer) {
      if (this.restoreContext) {
        await this.restoreContext()
        this.restoreContext = undefined
        if (this.abort.signal.aborted) return false
      }
      const { ThreeRenderer } = await import('../../../../src/three/renderer')
      if (this.abort.signal.aborted) return false
      const renderer = await ThreeRenderer.create(
        this.canvas,
        new URLSearchParams(location.search).has('gl'),
      )
      if (this.abort.signal.aborted) {
        await renderer.dispose()
        return false
      }
      this.renderer = renderer
      this.deviceEvents = new AbortController()
      const { signal } = this.deviceEvents
      renderer.geometryUpdates.addEventListener('update', this.callbacks.invalidate, { signal })
      renderer.lost.addEventListener('abort', () => this.callbacks.error(renderer.lost.reason), {
        signal,
      })
      this.listeners += 2
    }
    this.parked = false
    this.resize()
    return true
  }
  async releaseDevice() {
    const device = this.renderer
    if (!device) return
    this.deviceEvents?.abort()
    this.deviceEvents = undefined
    this.renderer = undefined
    if (!this.abort.signal.aborted) this.listeners -= 2
    await device.dispose()
  }
  async park() {
    this.parked = true
    this.renderer?.resize(1, 1)
    if (this.renderer?.backend === 'WebGPU') await this.releaseDevice()
    else if (this.renderer)
      this.restoreContext = await suspendContext(this.canvas, this.abort.signal, () =>
        this.releaseDevice(),
      )
  }
  private resize = () => {
    const { canvas, renderer } = this
    if (!this.parked && renderer && canvas.clientWidth && canvas.clientHeight) {
      renderer.resize(canvas.clientWidth, canvas.clientHeight)
      this.callbacks.invalidate()
    }
  }
  observe() {
    const { canvas, abort, callbacks } = this
    const listen = <K extends keyof HTMLElementEventMap>(
      event: K,
      listener: (e: HTMLElementEventMap[K]) => void,
    ) => {
      canvas.addEventListener(event, listener, { signal: abort.signal, passive: false })
      this.listeners++
    }
    const fly = () => (this.camera ??= this.pose && new FlyCamera(this.pose))
    listen('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary) return
      canvas.setPointerCapture(e.pointerId)
      canvas.focus({ preventScroll: true })
      this.down = { x: e.clientX, y: e.clientY, dragging: false }
    })
    listen('pointermove', (e) => {
      const d = this.down
      if (!d || !canvas.hasPointerCapture(e.pointerId)) return
      const dx = e.clientX - d.x,
        dy = e.clientY - d.y
      if (!d.dragging && Math.hypot(dx, dy) < 4) return
      d.dragging = true
      d.x = e.clientX
      d.y = e.clientY
      fly()?.look(dx, dy)
      callbacks.invalidate()
    })
    listen('pointerup', (e) => {
      if (!e.isPrimary || !this.down) return
      const { dragging, x, y } = this.down
      this.down = undefined
      if (!dragging && Math.hypot(x - e.clientX, y - e.clientY) < 4)
        callbacks.pick(...normalizedPoint(canvas.getBoundingClientRect(), e.clientX, e.clientY))
    })
    listen('lostpointercapture', () => (this.down = undefined))
    listen('wheel', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const camera = fly()
      if (camera) camera.fov = clamp(camera.fov + Math.sign(e.deltaY) * 2, 10, 110)
      callbacks.invalidate()
    })
    listen('keydown', (e) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return
      if (['KeyW', 'KeyS', 'KeyD', 'KeyA', 'KeyE', 'KeyQ', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
        this.keys.add(e.code)
        callbacks.invalidate()
      } else if (e.code === 'Space') {
        if (!e.repeat) callbacks.play()
      } else if (e.code === 'KeyF') this.reset()
      else return
      e.preventDefault()
      e.stopPropagation()
    })
    listen('keyup', (e) => this.keys.delete(e.code))
    listen('blur', () => this.keys.clear())
    window.addEventListener('blur', () => this.keys.clear(), { signal: abort.signal })
    this.listeners++
    this.observer = new ResizeObserver(this.resize)
    this.observer.observe(canvas)
    this.intersection = new IntersectionObserver((entries) => {
      if (abort.signal.aborted) return
      const visible = !!entries.at(-1)?.isIntersecting
      if (visible !== this.visible) {
        this.visible = visible
        if (!visible) this.keys.clear()
        callbacks.visibility(visible)
      }
      callbacks.invalidate()
    })
    this.intersection.observe(canvas)
  }
  prepare(world: World, geometry: Geometry) {
    return this.renderer!.prepare(world, geometry)
  }
  draw(stage: Stage, frame: Frame) {
    this.pose = this.camera?.pose() ?? frame.pose
    stage.draw(this.camera ? { ...frame, pose: this.pose } : frame)
    this.draws++
  }
  reset() {
    this.camera = undefined
    this.callbacks.invalidate()
  }
  move(delta: number) {
    if (!this.keys.size || !this.pose || !this.visible) return false
    const axis = (a: string, b: string) =>
      Number(this.keys.has('Key' + a)) - Number(this.keys.has('Key' + b))
    const speed = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 720 : 180
    const camera = (this.camera ??= new FlyCamera(this.pose))
    camera.move(axis('W', 'S'), axis('D', 'A'), axis('E', 'Q'), Math.min(delta, 0.12) * speed)
    return true
  }
  metrics() {
    const r = this.renderer
    return {
      id: this.id,
      instance: this.instance,
      pose: this.pose,
      visible: this.visible,
      parked: this.parked,
      draws: this.draws,
      listeners: this.listeners,
      device: r?.device,
      stats: r?.stats,
      memory: r?.memory,
      budget: r?.targetBudget,
      size: [this.canvas.width, this.canvas.height],
    }
  }
  disconnect() {
    this.abort.abort()
    this.deviceEvents?.abort()
    this.observer?.disconnect()
    this.intersection?.disconnect()
    this.keys.clear()
    this.listeners = 0
  }
}
