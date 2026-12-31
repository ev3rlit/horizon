import {
  Screen,
  type DisplayItem,
  type ScreenOptions,
  type Rect,
  type Presentation,
} from 'everlight-engine/ui'
import type { Keyboard } from './keyboard.js'

export { mountCanvas, paintCanvas, type CanvasOptions } from './canvas-v3.js'

const palette = { primary: '#f3f9fb', secondary: '#bcced4', accent: '#8de2d1', warning: '#ffc390' }
const symbols = new Map<string, Path2D>()
function shape(path: string) {
  if (!symbols.has(path)) {
    if (symbols.size >= 128) symbols.clear()
    symbols.set(path, new Path2D(path))
  }
  return symbols.get(path)!
}
function rounded(ctx: CanvasRenderingContext2D, r: Rect, radius: number, color: string) {
  ctx.beginPath()
  ctx.roundRect(r.x, r.y, r.width, r.height, radius)
  ctx.fillStyle = color
  ctx.fill()
}
function draw(
  ctx: CanvasRenderingContext2D,
  items: readonly DisplayItem[],
  reduceMotion: boolean,
  frame?: Presentation,
  embedded = false,
) {
  const light = frame?.theme === 'light'
  const ink = light
    ? { primary: '#282420', secondary: '#615b50', accent: '#244d43', warning: '#88350b' }
    : { primary: '#faf2df', secondary: '#c4bfae', accent: '#ebc786', warning: '#ffc390' }
  const buttonInk = light ? '#faf5e9' : '#241d15'
  for (const {
    node,
    rect,
    focused,
    hovered,
    pressed,
    text,
    ratio,
    radians,
    typography,
    inButton,
  } of items) {
    const { x, y, width: w, height: h } = rect
    if (embedded && node.kind === 'panel') continue
    ctx.save()
    if (frame && node.kind === 'panel') {
      rounded(ctx, rect, 16, light ? '#f8f2e6' : '#1a2125')
    } else if (frame && node.kind === 'button') {
      const base = light
        ? pressed
          ? '#13342d'
          : hovered
            ? '#3f685a'
            : '#244d43'
        : pressed
          ? '#bc955b'
          : hovered
            ? '#ffe2a1'
            : '#ebc786'
      rounded(ctx, rect, 8, node.disabled ? (light ? '#635e56' : '#aaa598') : base)
      if (focused) {
        ctx.lineWidth = 2
        ctx.strokeStyle = light ? '#244d43' : '#fff2d1'
        ctx.beginPath()
        ctx.roundRect(x - 3, y - 3, w + 6, h + 6, 10)
        ctx.stroke()
      }
    } else if (node.kind === 'panel') {
      const field = ctx.createLinearGradient(x, y, x + w, y + h)
      field.addColorStop(0, 'rgba(25,44,50,0.96)')
      field.addColorStop(1, 'rgba(10,23,30,0.94)')
      ctx.shadowColor = '#030b1066'
      ctx.shadowBlur = 14
      ctx.shadowOffsetY = 5
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, 16)
      ctx.fillStyle = field
      ctx.fill()
      ctx.shadowBlur = ctx.shadowOffsetY = 0
      ctx.strokeStyle = '#d3fff137'
      ctx.lineWidth = 1
      ctx.stroke()
    } else if (node.kind === 'button') {
      const base = node.tone === 'warning' ? '#653d28' : node.tone === 'accent' ? '#1d5251' : '#e2faff0d'
      rounded(ctx, rect, 10, pressed ? '#172d34' : hovered ? '#407071' : base)
      if (focused) {
        ctx.lineWidth = 2
        ctx.strokeStyle = '#a1f4df'
        ctx.stroke()
      }
    } else if (node.kind === 'icon') {
      const unit = Math.min(w, h) / 24
      ctx.translate(x + w / 2, y + h / 2)
      if (radians && !(reduceMotion && node.motion === 'decorative' && node.rotation?.kind === 'signal'))
        ctx.rotate(radians)
      ctx.scale(unit, unit)
      ctx.translate(-12, -12)
      ctx.strokeStyle = frame
        ? inButton
          ? buttonInk
          : ink[node.tone ?? 'primary']
        : palette[node.tone ?? 'primary']
      ctx.lineWidth = 2
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.stroke(shape(node.path))
    } else if (node.kind === 'text' && frame && typography) {
      ctx.fillStyle = inButton ? buttonInk : ink[node.tone ?? 'primary']
      ctx.font = typography.font
      ctx.direction = frame.direction
      const align = node.align ?? 'start'
      ctx.textAlign = align
      ctx.textBaseline = 'middle'
      const right = (align === 'start') === (frame.direction === 'rtl')
      const origin = x + (align === 'center' ? w / 2 : right ? w : 0)
      const lines = typography.lines.length ? typography.lines : [text ?? '']
      lines.forEach((line, i) => ctx.fillText(line, origin, y + (i + 0.5) * typography.lineHeight))
    } else if (node.kind === 'text') {
      ctx.fillStyle = palette[node.tone ?? 'primary']
      const font = Math.round(h * (node.weight === 'bold' ? 0.74 : 0.68))
      ctx.font =
        (node.weight === 'bold' ? 650 : 500) + ' ' + font + 'px system-ui, -apple-system, sans-serif'
      ctx.textAlign = node.align ?? 'start'
      ctx.textBaseline = 'middle'
      ctx.shadowColor = '#061015ae'
      ctx.shadowBlur = 3
      ctx.shadowOffsetY = 1
      const left = x + (node.align === 'end' ? w : node.align === 'center' ? w / 2 : 0)
      ctx.fillText(text ?? '', left, y + h / 2 + 0.5, w)
    } else if (node.kind === 'progress') {
      rounded(ctx, rect, h / 2, '#496168')
      if (ratio) {
        ctx.clip()
        ctx.fillStyle = palette[node.tone ?? 'accent']
        ctx.fillRect(x, y, w * ratio, h)
      }
    }
    ctx.restore()
  }
}

/** The canvas only covers the visible panels. Native elements mirror focus,
 * names and values for assistive technology. Engine rectangles own all hits. */
export function overlay(
  surface: HTMLCanvasElement,
  { keyboard, ...options }: Omit<ScreenOptions, 'paint'> & { keyboard?: Keyboard } = {},
) {
  const embedded = options.embedded ?? false
  const container = embedded ? surface.parentElement : document.body
  if (!container) throw Error('Attach the canvas before opening a screen.')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('Canvas 2D를 사용할 수 없습니다.')
  canvas.setAttribute('aria-hidden', 'true')
  canvas.className = 'game-ui'
  canvas.style.cssText = 'position:fixed;z-index:2;pointer-events:none;display:block'
  const mirror = document.createElement('section')
  mirror.setAttribute('aria-label', '게임 화면')
  mirror.style.cssText = 'position:fixed;inset:0;opacity:0;pointer-events:none;overflow:hidden;z-index:2'
  if (embedded) {
    canvas.style.position = mirror.style.position = 'absolute'
    mirror.setAttribute('aria-label', surface.getAttribute('aria-label') ?? '게임 화면')
  }
  container.append(canvas, mirror)
  const controls = new Map<string, HTMLElement>()
  const abort = new AbortController()
  const { signal } = abort
  let bounds = surface.getBoundingClientRect()
  let dpr = window.devicePixelRatio || 1
  const ui = new Screen({
    measure(text, font, direction) {
      ctx.font = font
      ctx.direction = direction
      return ctx.measureText(text).width
    },
    ...options,
    paint,
  })
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  motion.addEventListener('change', () => ui.invalidate(), { signal })
  function paint(commands: readonly DisplayItem[]) {
    if (!ctx) return
    const panels = commands.filter((i) => i.node.kind === 'panel')
    for (const [id, control] of controls) {
      const node = ui.item(id)?.node
      if (
        node?.kind !== 'button' &&
        node?.kind !== 'progress' &&
        !(node?.kind === 'text' && node.announce)
      ) {
        control.remove()
        controls.delete(id)
      }
    }
    if (!panels.length) {
      canvas.style.display = 'none'
      canvas.width = canvas.height = 1
      return
    }
    const padding = embedded ? 0 : 20
    const left = Math.floor(Math.min(...panels.map((i) => i.rect.x))) - padding
    const top = Math.floor(Math.min(...panels.map((i) => i.rect.y))) - padding
    const width = Math.ceil(Math.max(...panels.map((i) => i.rect.x + i.rect.width))) - left + padding
    const height = Math.ceil(Math.max(...panels.map((i) => i.rect.y + i.rect.height))) - top + padding
    if (embedded) surface.style.height = height + 'px'
    const dx = embedded ? 0 : bounds.left,
      dy = embedded ? 0 : bounds.top
    const w = Math.ceil(width * dpr),
      h = Math.ceil(height * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    Object.assign(canvas.style, {
      left: dx + left + 'px',
      top: dy + top + 'px',
      width: width + 'px',
      height: height + 'px',
      display: 'block',
    })
    ctx.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr)
    ctx.clearRect(left, top, width, height)
    const frame = ui.presentation
    if (frame) {
      mirror.lang = frame.locale
      mirror.dir = frame.direction
      mirror.dataset.version = canvas.dataset.version = String(frame.version)
    }
    draw(ctx, commands, motion.matches, frame, embedded)
    for (const item of commands) {
      const { node, rect } = item
      if (node.kind === 'text' && node.announce && node.id) {
        let live = controls.get(node.id)
        if (!live || live.dataset.kind !== 'text') {
          live?.remove()
          live = document.createElement('span')
          live.dataset.kind = node.kind
          live.dataset.widget = node.id
          live.setAttribute('role', 'status')
          live.setAttribute('aria-atomic', 'true')
          controls.set(node.id, live)
          mirror.appendChild(live)
        }
        live.setAttribute('aria-live', node.announce)
        if (live.textContent !== item.text) live.textContent = item.text ?? ''
        continue
      }
      if (node.kind !== 'button' && node.kind !== 'progress') continue
      let el = controls.get(node.id)
      if (!el || el.dataset.kind !== node.kind) {
        el?.remove()
        el = document.createElement(node.kind === 'button' ? 'button' : 'span')
        controls.set(node.id, el)
        el.dataset.kind = node.kind
        el.dataset.widget = node.id
        el.tabIndex = embedded && node.kind === 'button' ? 0 : -1
        if (node.kind === 'button') {
          ;(el as HTMLButtonElement).type = 'button'
          const id = node.id
          el.addEventListener('focus', () => ui.focus(id))
          if (embedded) el.addEventListener('blur', () => ui.focus())
          el.addEventListener('click', () => ui.press(id))
        } else {
          el.setAttribute('role', 'progressbar')
          el.setAttribute('aria-valuemin', '0')
          el.setAttribute('aria-valuemax', '1')
        }
        mirror.appendChild(el)
      }
      el.setAttribute('aria-label', node.label)
      if (node.kind === 'progress') {
        if (item.ratio === undefined) el.removeAttribute('aria-valuenow')
        else el.setAttribute('aria-valuenow', String(item.ratio))
      } else {
        ;(el as HTMLButtonElement).disabled = !!node.disabled
        if (node.expanded === undefined) el.removeAttribute('aria-expanded')
        else el.setAttribute('aria-expanded', String(node.expanded))
      }
      Object.assign(el.style, {
        position: 'absolute',
        margin: '0',
        padding: '0',
        border: '0',
        left: dx + rect.x + 'px',
        top: dy + rect.y + 'px',
        height: rect.height + 'px',
        width: rect.width + 'px',
      })
    }
  }
  function resize() {
    bounds = surface.getBoundingClientRect()
    dpr = window.devicePixelRatio || 1
    if (bounds.width && bounds.height) ui.resize(bounds.width, embedded ? 1 : bounds.height)
    ui.invalidate()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(surface)
  window.addEventListener('resize', resize, { signal })
  resize()
  const pointer = (ev: PointerEvent) => {
    if (ev.target !== surface && !surface.hasPointerCapture(ev.pointerId)) return
    if (embedded) bounds = surface.getBoundingClientRect()
    if (ev.type === 'pointerdown' && ev.button !== 0) return
    const x = ev.clientX - bounds.left,
      y = ev.clientY - bounds.top
    const kind =
      ev.type === 'pointerdown'
        ? 'down'
        : ev.type === 'pointermove'
          ? 'move'
          : ev.type === 'pointerup'
            ? 'up'
            : 'cancel'
    const consumed = ui.pointer(kind, x, y, ev.pointerId)
    if (kind === 'move') surface.style.cursor = ui.hit(x, y) ? 'pointer' : ''
    if (!consumed) return
    if (kind === 'down') {
      surface.setPointerCapture(ev.pointerId)
      const active = embedded && ui.focused ? controls.get(ui.focused) : surface
      active?.focus({ preventScroll: true })
    }
    if ((kind === 'up' || kind === 'cancel') && surface.hasPointerCapture(ev.pointerId))
      surface.releasePointerCapture(ev.pointerId)
    ev.preventDefault()
    ev.stopImmediatePropagation()
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const)
    window.addEventListener(type, pointer, { signal, capture: true })
  function onKey(e: KeyboardEvent) {
    // Embedded screens share the document's native tab order. Keyboard
    // activation goes through the mirrored button's click exactly once.
    if (embedded) {
      if (e.repeat && mirror.contains(e.target as Node) && (e.code === 'Enter' || e.code === 'Space'))
        evict(e)
      return e.defaultPrevented
    }
    if (
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement
    )
      return false
    const active =
      e.repeat && (e.code === 'Enter' || e.code === 'Space') ? !!ui.focused : ui.key(e.code, e.shiftKey)
    if (active) {
      evict(e)
      if (ui.focused) controls.get(ui.focused)?.focus({ preventScroll: true })
      else surface.focus({ preventScroll: true })
    }
    return active
  }
  if (keyboard) signal.addEventListener('abort', keyboard.delegate(onKey), { once: true })
  else window.addEventListener('keydown', onKey, { capture: true, signal })
  function evict(event: Event) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  let pollPads = false
  window.addEventListener(
    'gamepadconnected',
    () => {
      pollPads = true
    },
    { signal },
  )
  window.addEventListener(
    'blur',
    () => {
      ui.focus()
      ui.pad({})
    },
    { signal },
  )
  return {
    ui,
    poll() {
      if (keyboard || !pollPads || !document.hasFocus()) return
      const gamepad = navigator.getGamepads().find(Boolean)
      if (!gamepad) {
        ui.pad({})
        pollPads = false
        return
      }
      const down = (i: number) => gamepad.buttons[i]?.pressed
      ui.pad({
        accept: down(0),
        back: down(1),
        next: down(13) || down(15),
        previous: down(12) || down(14),
      })
    },
    dispose() {
      abort.abort()
      observer.disconnect()
      surface.style.cursor = ''
      ui.clear()
      controls.clear()
      mirror.remove()
      canvas.remove()
    },
  }
}
