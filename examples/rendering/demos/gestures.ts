import { q } from './hud'
import type { Input } from './spec'

/** Consume relative input exactly once, even when the GPU takes several events per frame. */
export function gestures(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  pick: (point: NonNullable<Input['pointer']>) => void,
) {
  const stick = q('#stick'),
    knob = q('#stick i')
  const keys = new Set<string>()
  const steer = new Set<string>()
  const held = new Set<string>()
  let dx = 0,
    dy = 0,
    zoom = 0
  let drag: { id: number; x: number; y: number; active: boolean } | undefined
  function clear() {
    keys.clear()
    steer.clear()
    held.clear()
    knob.style.transform = ''
    drag = undefined
    canvas.classList.remove('drag')
    dx = dy = zoom = 0
  }
  signal.addEventListener('abort', clear)
  canvas.onpointerdown = (e) => {
    if (drag || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, active: false }
    canvas.classList.add('drag')
  }
  function move(e: PointerEvent) {
    if (!drag || drag.id !== e.pointerId) return
    const x = e.clientX - drag.x,
      y = e.clientY - drag.y
    if (!drag.active && Math.hypot(x, y) < 4) return
    const scale = 2.5 / Math.max(320, canvas.clientHeight)
    dx += x * scale
    dy -= y * scale
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, active: true }
  }
  canvas.onpointermove = move
  canvas.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    move(e)
    if (!drag.active) {
      const r = canvas.getBoundingClientRect()
      pick({
        x: (e.clientX - r.left) / r.width,
        y: (e.clientY - r.top) / r.height,
        aspect: canvas.width / canvas.height,
      })
    }
  }
  canvas.onlostpointercapture = (e) => {
    if (drag?.id !== e.pointerId) return
    drag = undefined
    canvas.classList.remove('drag')
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    zoom -= Math.max(-0.35, Math.min(0.35, e.deltaY * (e.deltaMode === 0 ? 0.0015 : 0.04)))
  }
  const drive = (e: PointerEvent) => {
    if (!stick.hasPointerCapture(e.pointerId)) return
    const r = stick.getBoundingClientRect(),
      x = e.clientX - r.left - r.width / 2,
      y = e.clientY - r.top - r.height / 2
    const scale = Math.min(1, 33 / Math.hypot(x, y))
    knob.style.transform = 'translate(' + x * scale + 'px,' + y * scale + 'px)'
    steer.clear()
    if (Math.abs(x * scale) > 10) steer.add(x > 0 ? 'KeyD' : 'KeyA')
    if (Math.abs(y * scale) > 10) steer.add(y > 0 ? 'KeyS' : 'KeyW')
  }
  stick.addEventListener(
    'pointerdown',
    (e) => {
      stick.setPointerCapture(e.pointerId)
      drive(e)
    },
    { signal },
  )
  stick.addEventListener('pointermove', drive, { signal })
  stick.addEventListener(
    'lostpointercapture',
    () => {
      steer.clear()
      knob.style.transform = ''
    },
    { signal },
  )
  const boost = q('#boost')
  boost.addEventListener(
    'pointerdown',
    (e) => {
      boost.setPointerCapture(e.pointerId)
      held.add('ShiftLeft')
    },
    { signal },
  )
  boost.addEventListener('lostpointercapture', () => held.delete('ShiftLeft'), { signal })
  return {
    keys,
    clear,
    get changed() {
      return !!(dx || dy || zoom)
    },
    read() {
      const input: Pick<Input, 'look' | 'zoom'> & { keys: string[] } = {
        keys: [...keys, ...steer, ...held],
      }
      if (dx || dy) input.look = [dx, dy]
      if (zoom) input.zoom = zoom
      dx = dy = zoom = 0
      return input
    },
  }
}
