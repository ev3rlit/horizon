import { orbit } from './walk'
import { driving, type Journey, type DriveInput } from './vehicle'

const moves = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyQ',
  'KeyC',
  'ShiftLeft',
  'ShiftRight',
])

/** Resolve physical key codes, a look drag and an independent touch stick to one intent. */
export function walkingInput(main: HTMLElement, current: () => Journey | undefined, unlock: () => void) {
  const stick = document.querySelector<HTMLElement>('#stick')!
  const knob = stick.querySelector('i')!
  const down = new Set<string>()
  type Press = { id: number; x: number; y: number }
  let pan: Press | undefined
  let pad: Press | undefined
  let x = 0,
    y = 0
  function clear() {
    down.clear()
    pan = pad = undefined
    x = y = 0
    stick.hidden = true
  }
  function key(code: string) {
    if (!moves.has(code) && !(code === 'Space' && current() && driving(current()!.bike))) return false
    if (!down.has(code)) unlock()
    down.add(code)
    return true
  }
  const held = (a: string, b?: string) => Number(down.has(a) || (!!b && down.has(b)))
  function intent(): DriveInput {
    return {
      forward: held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown') - y,
      right: held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft') + x,
      run: !!held('ShiftLeft', 'ShiftRight') || Math.hypot(x, y) > 0.92,
      turn: held('KeyC') - held('KeyQ'),
      brake: down.has('Space'),
    }
  }
  window.addEventListener('keyup', (e) => down.delete(e.code))
  window.addEventListener('blur', clear)
  main.addEventListener('pointerdown', (e) => {
    if (!current() || e.button !== 0 || (e.target as Element).closest('button')) return
    unlock()
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY }
    if (e.pointerType === 'touch' && p.x < main.clientWidth * 0.45 && !pad) {
      pad = p
      stick.hidden = false
      stick.style.left = p.x + 'px'
      stick.style.top = p.y + 'px'
      knob.style.transform = ''
    } else if (!pan) pan = p
    else return
    main.setPointerCapture(e.pointerId)
  })
  main.addEventListener('pointermove', (e) => {
    const s = current()
    if (!s) return
    if (e.pointerId === pan?.id) {
      const rate = 4 / Math.max(590, main.clientWidth)
      if (driving(s.bike)) s.bike.lookUntil = s.time + 1.1
      s.bike.locating = false
      orbit(s, (e.clientX - pan.x) * rate, (e.clientY - pan.y) * rate)
      pan.x = e.clientX
      pan.y = e.clientY
    } else if (e.pointerId === pad?.id) {
      const dx = e.clientX - pad.x,
        dy = e.clientY - pad.y
      const mag = Math.hypot(dx, dy)
      x = mag < 6 ? 0 : dx / Math.max(mag, 55)
      y = mag < 6 ? 0 : dy / Math.max(mag, 55)
      knob.style.transform = 'translate(' + x * 34 + 'px,' + y * 34 + 'px)'
    }
  })
  function release(e: PointerEvent) {
    if (e.pointerId === pan?.id) pan = undefined
    if (e.pointerId === pad?.id) {
      pad = undefined
      x = y = 0
      stick.hidden = true
    }
  }
  main.addEventListener('pointerup', release)
  main.addEventListener('pointercancel', release)
  main.addEventListener('lostpointercapture', release)
  main.addEventListener(
    'wheel',
    (e) => {
      const s = current()
      if (!s || e.ctrlKey) return
      e.preventDefault()
      orbit(s, 0, 0, Math.sign(e.deltaY) * Math.min(0.65, Math.abs(e.deltaY) * 0.009))
    },
    { passive: false },
  )
  const brake = document.querySelector<HTMLButtonElement>('#brake')!
  brake.addEventListener('pointerdown', (e) => {
    brake.setPointerCapture(e.pointerId)
    key('Space')
  })
  brake.addEventListener('lostpointercapture', () => down.delete('Space'))
  return { clear, key, intent }
}
