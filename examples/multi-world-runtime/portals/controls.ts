export function controls(
  canvas: HTMLCanvasElement,
  stick: HTMLElement,
  turn: () => void,
  reset: () => void,
) {
  const keys = new Set<string>()
  const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  const buttons = new Set([
    ...arrows,
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'KeyQ',
    'KeyE',
    'KeyR',
    'Space',
    'ShiftLeft',
    'ShiftRight',
  ])
  const events = new AbortController()
  const { signal } = events
  let dx = 0,
    dy = 0,
    x = 0,
    z = 0
  let drag: { id: number; x: number; y: number } | undefined
  let pad: number | undefined
  function center() {
    pad = undefined
    x = z = 0
    stick.style.setProperty('--x', '0px')
    stick.style.setProperty('--z', '0px')
  }
  function clear() {
    center()
    keys.clear()
    drag = undefined
    dx = dy = 0
  }
  window.addEventListener('blur', clear, { signal })
  document.addEventListener('visibilitychange', clear, { signal })
  window.addEventListener(
    'keydown',
    (e) => {
      if (!buttons.has(e.code) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return
      e.preventDefault()
      keys.add(e.code)
      if (!e.repeat) {
        if (e.code === 'Space') turn()
        if (e.code === 'KeyR') reset()
      }
    },
    { signal },
  )
  window.addEventListener('keyup', (e) => keys.delete(e.code), { signal })
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (drag || e.button !== 0) return
      canvas.focus({ preventScroll: true })
      canvas.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
    },
    { signal },
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (drag?.id !== e.pointerId) return
      dx += e.clientX - drag.x
      dy += e.clientY - drag.y
      drag.x = e.clientX
      drag.y = e.clientY
    },
    { signal },
  )
  canvas.addEventListener(
    'lostpointercapture',
    (e) => {
      if (drag?.id === e.pointerId) drag = undefined
    },
    { signal },
  )
  function update(e: PointerEvent) {
    if (pad !== e.pointerId) return
    const bounds = stick.getBoundingClientRect(),
      radius = bounds.width * 0.32
    x = e.clientX - bounds.left - bounds.width / 2
    z = e.clientY - bounds.top - bounds.height / 2
    const norm = Math.max(radius, Math.hypot(x, z))
    x /= norm
    z /= norm
    stick.style.setProperty('--x', x * radius + 'px')
    stick.style.setProperty('--z', z * radius + 'px')
  }
  stick.addEventListener(
    'pointerdown',
    (e) => {
      if (pad !== undefined) return
      pad = e.pointerId
      stick.setPointerCapture(pad)
      update(e)
    },
    { signal },
  )
  stick.addEventListener('pointermove', update, { signal })
  stick.addEventListener(
    'lostpointercapture',
    (e) => {
      if (pad === e.pointerId) center()
    },
    { signal },
  )
  const held = (...codes: string[]) => Number(codes.some((key) => keys.has(key)))
  return {
    clear,
    close() {
      events.abort()
    },
    read(dt: number) {
      const horizontal = x + held('KeyD') - held('KeyA')
      const vertical = -z + held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown')
      const distance =
        (dt * (held('ShiftLeft', 'ShiftRight') ? 6.6 : 3.55)) /
        Math.max(1, Math.hypot(horizontal, vertical))
      const rate = 2.7 / Math.min(canvas.clientWidth, 740)
      const turn = dx * rate + dt * 2.25 * (held('ArrowRight', 'KeyE') - held('ArrowLeft', 'KeyQ'))
      const tilt = -dy * rate
      dx = dy = 0
      return { turn, tilt, right: horizontal * distance, forward: vertical * distance }
    },
  }
}
