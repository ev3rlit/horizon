import type { Host } from './host'

export function controls(g: Host) {
  const keys = new Set<string>()
  let padX = 0,
    padY = 0,
    dx = 0,
    dz = 0,
    lastPad: boolean[] = []
  let stick: { id: number; x: number; y: number } | null = null
  const { ui } = g
  function move(k: string) {
    if (ui.busy) return
    if (k === 'Escape') return ui.back()
    if (k === 'Tab' && !ui.held && ui.scene === 'Field') return g.book()
    if (ui.held || ui.scene === 'Title' || ui.scene === 'Ending') {
      if ((k === 'KeyE' && ui.page !== 'Journal') || k === 'Enter' || k === 'Space') {
        const b = ui.buttons()
        const el = b.find((v) => v === document.activeElement) ?? b.find((v) => v.dataset.go !== 'back')
        el?.click()
      } else if (['ArrowUp', 'ArrowLeft', 'KeyW', 'KeyA', 'KeyQ', 'Prev'].includes(k)) ui.cycle(-1)
      else if (['ArrowDown', 'ArrowRight', 'KeyS', 'KeyD', 'KeyE', 'Next', 'Tab'].includes(k))
        ui.cycle(1)
      return
    }
    if (ui.scene === 'Field') {
      if (k === 'KeyE' || k === 'Enter' || k === 'Space') g.interact()
      if (k === 'KeyM') g.map()
      if (k === 'KeyR') g.field.reset()
    } else if (k === 'Digit1' || k === 'Digit2') {
      ui.act(k === 'Digit1' ? 'strike' : 'guard')
    } else if (k === 'Space' || k === 'Enter' || k === 'KeyE') g.togglePause()
  }
  const clear = () => {
    keys.clear()
    dx = dz = 0
    stick = null
  }
  let onField = false
  ui.onChange = () => {
    // A crossing repaints markers while a key or touch stick may still be held.
    if (!onField || ui.page !== 'Field') clear()
    onField = ui.page === 'Field'
    if (onField) {
      const nub = ui.root.querySelector<HTMLElement>('.r-stick i')
      if (stick && nub) nub.style.transform = `translate(${dx * 29}px,${dz * 29}px)`
      g.adventure.update()
    }
  }
  const canvas = document.getElementById('world')
  const fieldTarget = (e: MouseEvent) =>
    ui.page === 'Field' &&
    e.target instanceof Element &&
    (e.target === canvas || !!e.target.closest('#rpg .pin'))
  // Take the secondary button before the canvas captures it for orbiting.
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 2 || !fieldTarget(e)) return
      e.preventDefault()
      e.stopPropagation()
      if (ui.busy) return
      g.audio.unlock()
      const pin = (e.target as Element).closest<HTMLElement>('.pin')
      if (pin?.dataset.go) ui.act(pin.dataset.go)
      else {
        g.adventure.clear()
        g.field.aim(e.clientX, e.clientY)
      }
    },
    true,
  )
  function mapPoint(e: MouseEvent) {
    if (ui.busy || ui.page !== 'Map' || !(e.target instanceof Element)) return
    const map = e.target.closest('.r-atlas')
    if (!map || e.target.closest('button')) return
    e.preventDefault()
    const box = map.getBoundingClientRect()
    g.adventure.pointMap((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height)
  }
  ui.root.addEventListener('click', mapPoint)
  window.addEventListener('contextmenu', (e) => {
    if (fieldTarget(e)) e.preventDefault()
    else mapPoint(e)
  })
  window.addEventListener('blur', clear)
  window.addEventListener('keyup', (e) => keys.delete(e.code))
  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.metaKey || e.altKey || e.ctrlKey) return
    if (e.target instanceof HTMLInputElement && e.code !== 'Escape') {
      if (e.code === 'Enter') {
        e.preventDefault()
        ui.root.querySelector<HTMLButtonElement>('button.main')?.click()
      }
      return
    }
    if (e.code === 'Tab' && ui.held) return
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      keys.add(e.code)
      return
    }
    if (!/^(Arrow(Up|Right|Down|Left)|Tab|Escape|Space|Enter|Digit[12]|Key[WASDQERM])$/.test(e.code))
      return
    e.preventDefault()
    if (e.repeat) return
    keys.add(e.code)
    g.audio.unlock()
    move(e.code)
  })
  ui.root.addEventListener('pointerdown', (e) => {
    if (!(e.target as Element).closest('.r-stick')) return
    const area = (e.target as Element).closest('.r-stick')!
    const box = area.getBoundingClientRect()
    stick = { id: e.pointerId, x: box.x + box.width / 2, y: box.y + box.height / 2 }
    ui.root.setPointerCapture(e.pointerId)
    drag(e)
  })
  function drag(e: PointerEvent) {
    if (!stick || e.pointerId !== stick.id) return
    const x = e.clientX - stick.x,
      z = e.clientY - stick.y,
      d = Math.max(34, Math.hypot(x, z))
    dx = x / d
    dz = z / d
    const nub = ui.root.querySelector<HTMLElement>('.r-stick i')
    if (nub) nub.style.transform = `translate(${dx * 29}px,${dz * 29}px)`
  }
  ui.root.addEventListener('pointermove', drag)
  ui.root.addEventListener('lostpointercapture', (e) => {
    if (e.pointerId !== stick?.id) return
    dx = dz = 0
    stick = null
    const nub = ui.root.querySelector<HTMLElement>('.r-stick i')
    if (nub) nub.style.transform = ''
  })
  let repeat = 0
  return (dt: number) => {
    const pad = navigator.getGamepads?.().find(Boolean)
    padX = padY = 0
    if (pad) {
      const axis = (n: number) => (Math.abs(pad.axes[n]) > 0.22 ? pad.axes[n] : 0)
      const buttons = pad.buttons.map((b) => b.pressed)
      const pressed = (i: number) => Number(!!buttons[i])
      padX = axis(0) + pressed(15) - pressed(14)
      padY = axis(1) + pressed(13) - pressed(12)
      for (const [i, cmd] of [
        'Enter',
        'Escape',
        'Digit1',
        'Digit2',
        'Prev',
        'Next',
        '',
        '',
        'Tab',
        'Escape',
      ].entries()) {
        if (cmd && buttons[i] && !lastPad[i]) move(cmd)
      }
      lastPad = buttons
      if (ui.held || ui.scene === 'Title' || ui.scene === 'Ending') {
        repeat -= dt
        if (Math.max(Math.abs(padX), Math.abs(padY)) < 0.5) repeat = 0
        else if (repeat <= 0) {
          move(padY + padX < 0 ? 'Prev' : 'Next')
          repeat = 0.28
        }
      } else {
        if (axis(2)) g.field.rotate(axis(2) * dt * 2)
        const zoom = pressed(6) - pressed(7)
        if (zoom)
          document
            .getElementById('world')
            ?.dispatchEvent(new WheelEvent('wheel', { deltaY: zoom * dt * 500 }))
      }
    }
    const held = (a: string, b: string) => Number(keys.has(a) || keys.has(b))
    return {
      running: !!held('ShiftLeft', 'ShiftRight') || !!lastPad[10],
      x: padX + dx + held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'),
      z: padY + dz + held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp'),
    }
  }
}
