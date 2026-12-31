/** @module Native DOM controls for portable frames, with keyed input ownership. */
import type { UIFrame, UIItem } from './frame.js'
import { paintElement, setValue, tag, validateFrame } from './web-elements.js'

export type { UIFrame, UIItem } from './frame.js'
export type UIEvent = {
  kind: 'activate' | 'preview' | 'commit' | 'cancel' | 'move'
  key: string
  value?: number | string | boolean
  target?: string
}
export type PadKey = 'next' | 'previous' | 'accept' | 'back' | 'left' | 'right'
export type UIOptions = {
  onEvent?: (action: string, event: UIEvent) => void
  /** Hand activation keys to the connected keyboard. Feed the chosen Action back through consume. */
  confirmAction?: string
  /** This check runs again at release. Call invalidate on every intermediate authority change. */
  authorize?: (item: UIItem) => boolean
  lang?: string
  dir?: 'ltr' | 'rtl'
  label?: string
}
type Binding = { item: UIItem; el: HTMLElement; composing?: boolean; dirty?: boolean }
type Press = { binding: Binding; pointer: number; destination?: Binding; cancelled: boolean }
type Metrics = {
  created: number
  removed: number
  updated: number
  events: number
  capturesCanceled: number
}

/** A game listening at window capture can defer to the mounted control before dispatch. */
export function ownsDOMInput(event: Event) {
  return event
    .composedPath()
    .some((node) => node instanceof HTMLElement && node.dataset.everlightInput !== undefined)
}

function bindingChanged(a: UIItem, b: UIItem) {
  return (
    a.role !== b.role ||
    a.generation !== b.generation ||
    a.action !== b.action ||
    a.modal !== b.modal ||
    a.disabled !== b.disabled ||
    a.draggable !== b.draggable ||
    ((tag(b) === 'button' || b.role === 'checkbox') && a.value !== b.value)
  )
}
function same(a: UIItem, b: UIItem) {
  const keys = Object.keys(a) as (keyof UIItem)[]
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k], b[k]))
}

function fieldValue(el: HTMLInputElement | HTMLSelectElement) {
  if (el instanceof HTMLSelectElement) return el.value
  if (el.type === 'checkbox') return el.checked
  if (el.type === 'range' || el.type === 'number') return el.valueAsNumber
  return el.value
}

let serial = 0
/** Mount a frame into a private, disposable subtree. Reuse stable keyed controls across updates. */
export function mountDOM(root: HTMLElement, options: UIOptions = {}) {
  return mountElements(root, options, false)
}

/** The same input path serves visible DOM controls and a canvas accessibility layer. */
export function mountElements(root: HTMLElement, options: UIOptions, mirror: boolean) {
  const doc = root.ownerDocument,
    layer = doc.createElement('section')
  const owner = ++serial
  const abort = new AbortController()
  const signal = abort.signal
  const metrics: Metrics = { created: 0, removed: 0, updated: 0, events: 0, capturesCanceled: 0 }
  const entries = new Map<string, Binding>()
  const focusStack = new Map<string, string | undefined>()
  let order: Binding[] = []
  let modal: string | undefined
  let press: Press | undefined
  let lifted: Binding | undefined
  let keyboard: Binding | undefined
  let confirmation: Binding | undefined
  let blockedClick: HTMLElement | undefined
  let disposed = false
  layer.style.position = mirror ? 'absolute' : 'relative'
  layer.style.overflow = 'hidden'
  if (mirror) layer.style.pointerEvents = 'none'
  layer.lang = options.lang ?? root.lang
  layer.dir = options.dir ?? root.dir
  layer.dataset.everlightInput = ''
  if (options.confirmAction) layer.dataset.everlightConfirm = options.confirmAction
  layer.setAttribute('aria-label', options.label ?? 'Interface')
  root.append(layer)

  const allowed = (b: Binding) =>
    !disposed &&
    entries.get(b.item.key) === b &&
    !!b.item.action &&
    !b.item.disabled &&
    !b.el.inert &&
    (options.authorize?.(b.item) ?? true)
  function send(b: Binding, kind: UIEvent['kind'], value?: UIEvent['value'], target?: string) {
    if (!allowed(b)) return false
    metrics.events++
    options.onEvent?.(b.item.action!, {
      kind,
      key: b.item.key,
      ...(value === undefined ? {} : { value }),
      ...(target ? { target } : {}),
    })
    return true
  }
  function reset(b: Binding) {
    b.composing = b.dirty = false
    b.el.removeAttribute('aria-invalid')
    b.el.removeAttribute('data-lifted')
    setValue(b.el, b.item)
  }
  function cancelCapture() {
    if (!press || press.cancelled) return
    press.cancelled = true
    metrics.capturesCanceled++
  }
  function invalidate(key?: string) {
    if (press && (!key || press.binding.item.key === key || press.destination?.item.key === key))
      cancelCapture()
    if (keyboard && (!key || keyboard.item.key === key)) keyboard = undefined
    if (confirmation && (!key || confirmation.item.key === key)) confirmation = undefined
    if (lifted && (!key || lifted.item.key === key)) lifted = undefined
    if (key !== undefined) {
      const b = entries.get(key)
      if (b) reset(b)
    } else for (const b of entries.values()) reset(b)
  }
  function active() {
    return order.find((b) => b.el === doc.activeElement)
  }
  function focusable() {
    return order.filter((b) => b.item.role !== 'dialog' && allowed(b))
  }
  function cycle(step: number) {
    const list = focusable()
    if (!list.length) return false
    const i = list.findIndex((b) => b.el === doc.activeElement)
    list[i < 0 ? (step < 0 ? list.length - 1 : 0) : (i + step + list.length) % list.length].el.focus()
    return true
  }
  function preview(b: Binding) {
    const el = b.el
    if (
      !(el instanceof HTMLInputElement || el instanceof HTMLSelectElement) ||
      b.composing ||
      !allowed(b)
    )
      return false
    b.dirty = true
    const value = fieldValue(el)
    if (!el.validity.valid || (typeof value === 'number' && !Number.isFinite(value))) {
      el.setAttribute('aria-invalid', 'true')
      return false
    }
    el.removeAttribute('aria-invalid')
    return send(b, 'preview', value)
  }
  function commit(b: Binding) {
    const el = b.el
    if (
      !(el instanceof HTMLInputElement || el instanceof HTMLSelectElement) ||
      b.composing ||
      !b.dirty ||
      !allowed(b)
    )
      return false
    if (el.getAttribute('aria-invalid') === 'true') return false
    const value = fieldValue(el)
    b.dirty = false
    return send(b, 'commit', value)
  }
  function cancel(b: Binding) {
    const changed = b.dirty || b.composing
    invalidate(b.item.key)
    return changed || b.item.role === 'dialog' ? send(b, 'cancel', b.item.value) : false
  }
  function activate(b: Binding) {
    if (!allowed(b)) return false
    if (lifted) {
      const src = lifted
      lifted = undefined
      src.el.removeAttribute('data-lifted')
      return src !== b && b.item.draggable && allowed(src)
        ? send(src, 'move', src.item.value, b.item.key)
        : false
    }
    if (b.item.draggable) {
      lifted = b
      b.el.dataset.lifted = 'true'
      return true
    }
    if (b.el instanceof HTMLInputElement) {
      if (b.el.type === 'checkbox') {
        b.el.checked = !b.el.checked
        return preview(b) && commit(b)
      }
      return commit(b)
    }
    return send(b, 'activate', b.item.value)
  }
  function pad(key: PadKey): boolean {
    if (disposed) return false
    const b = active()
    if (key === 'next' || key === 'previous') return cycle(key === 'next' ? 1 : -1)
    if (key === 'back') {
      if (lifted) {
        invalidate(lifted.item.key)
        return true
      }
      if (b && (b.dirty || b.composing || press?.binding === b)) {
        cancel(b)
        return true
      }
      const dialog = modal && entries.get(modal)
      if (dialog) {
        cancel(dialog)
        return true
      }
      return false
    }
    if (!b || !allowed(b)) return false
    if (key === 'accept') return activate(b)
    if (b.item.role === 'slider' && b.el instanceof HTMLInputElement) {
      if (key === 'left') b.el.stepDown()
      else b.el.stepUp()
      return preview(b) && commit(b)
    }
    return cycle(key === 'left' ? -1 : 1)
  }
  /** Map a successful release to the button that owned the original press. Never retarget it. */
  function consume(event: { actionId: string; phase: string }): boolean {
    if (disposed || !options.confirmAction || event.actionId !== options.confirmAction) return false
    if (event.phase === 'triggered') {
      const b = active()
      if (!confirmation && b?.el instanceof HTMLButtonElement && allowed(b)) confirmation = b
    } else if (event.phase === 'completed' || event.phase === 'canceled') {
      const b = confirmation
      confirmation = undefined
      if (event.phase === 'completed' && b && active() === b) activate(b)
    }
    return true
  }
  function at(event: PointerEvent) {
    const node = doc.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-key]')
    return node && layer.contains(node) ? entries.get(node.dataset.key!) : undefined
  }
  const get = (event: Event) => {
    const el = event.target instanceof Element && event.target.closest<HTMLElement>('[data-key]')
    return el && layer.contains(el) ? entries.get(el.dataset.key!) : undefined
  }
  layer.addEventListener(
    'pointerdown',
    (e) => {
      const b = get(e)
      if (modal || b) e.stopPropagation()
      if (!b || !allowed(b) || e.button !== 0) return
      blockedClick = undefined
      if (press?.pointer === e.pointerId) press = undefined
      if (press) {
        e.preventDefault()
        return
      }
      press = { binding: b, pointer: e.pointerId, cancelled: false }
      if (b.el instanceof HTMLButtonElement) b.el.setPointerCapture(e.pointerId)
    },
    { signal },
  )
  layer.addEventListener(
    'pointermove',
    (e) => {
      if (modal || press || get(e)) e.stopPropagation()
      if (!press || press.pointer !== e.pointerId) return
      const b = press.binding
      if (b.item.draggable) press.destination = at(e)
      else if (b.el instanceof HTMLButtonElement && at(e) !== b) cancelCapture()
    },
    { signal },
  )
  function release(e: PointerEvent) {
    if (modal || press || get(e)) e.stopPropagation()
    if (!press || press.pointer !== e.pointerId) return
    const { binding: b, cancelled } = press
    const rejected = cancelled || !allowed(b)
    if (e.type !== 'pointerup' || rejected) cancelCapture()
    press = undefined
    if (rejected) {
      blockedClick = b.el
      return
    }
    if (e.type !== 'pointerup') {
      cancel(b)
      return
    }
    if (b.el instanceof HTMLButtonElement) {
      const drop = at(e)
      if (!drop || !allowed(drop)) return
      if (drop === b) activate(b)
      else if (b.item.draggable && drop.item.draggable) send(b, 'move', b.item.value, drop.item.key)
    } else if (b.item.role === 'slider') commit(b)
  }
  // Removed controls can lose pointer capture without bubbling through the layer.
  function outside(e: PointerEvent) {
    if (press?.pointer === e.pointerId && !e.composedPath().includes(layer)) {
      const { binding, cancelled } = press
      cancelCapture()
      press = undefined
      e.stopPropagation()
      if (!cancelled) cancel(binding)
    }
  }
  doc.addEventListener('pointerup', outside, { capture: true, signal })
  doc.addEventListener('pointercancel', outside, { capture: true, signal })
  layer.addEventListener('pointerup', release, { signal })
  layer.addEventListener('pointercancel', release, { signal })
  layer.addEventListener('lostpointercapture', release, { signal })
  layer.addEventListener(
    'click',
    (e) => {
      const b = get(e)
      if (modal || b) e.stopPropagation()
      if (b && blockedClick === b.el && e.detail > 0) {
        e.preventDefault()
        blockedClick = undefined
        return
      }
      if (!b || !(b.el instanceof HTMLButtonElement)) return
      e.preventDefault()
      // Pointer releases are owned above. Keyboard, accessibility and DOM click()
      // use one native click with no pointer click count.
      if (e.detail === 0 && !press) activate(b)
    },
    { signal },
  )
  layer.addEventListener(
    'compositionstart',
    (e) => {
      const b = get(e)
      if (b && allowed(b)) {
        b.composing = true
        b.dirty = true
      }
    },
    { signal },
  )
  layer.addEventListener(
    'compositionend',
    (e) => {
      const b = get(e)
      if (!b?.composing) return
      b.composing = false
      preview(b)
    },
    { signal },
  )
  layer.addEventListener(
    'input',
    (e) => {
      e.stopPropagation()
      const b = get(e)
      if (b && !b.composing && !(press?.binding === b && press.cancelled)) preview(b)
    },
    { signal },
  )
  layer.addEventListener(
    'change',
    (e) => {
      e.stopPropagation()
      const b = get(e)
      if (!b || (press?.binding === b && press.cancelled)) return
      if (
        b.el instanceof HTMLSelectElement ||
        b.item.role === 'checkbox' ||
        b.item.role === 'switch' ||
        (b.item.role === 'slider' && !press)
      )
        commit(b)
    },
    { signal },
  )
  layer.addEventListener(
    'keydown',
    (e) => {
      const b = get(e)
      if (!modal && !b) return
      e.stopPropagation()
      if (e.isComposing || b?.composing || e.keyCode === 229) return
      if (e.defaultPrevented) return
      if (e.key === 'Tab' && modal) {
        e.preventDefault()
        cycle(e.shiftKey ? -1 : 1)
        return
      }
      if (e.key === 'Escape') {
        if (pad('back')) e.preventDefault()
        return
      }
      if (!b || !allowed(b)) return
      if (
        (e.key === 'Enter' || e.key === ' ') &&
        e.repeat &&
        (b.el instanceof HTMLButtonElement || e.key === 'Enter')
      ) {
        e.preventDefault()
        return
      }
      if (e.key === ' ' && b.el instanceof HTMLButtonElement) {
        e.preventDefault()
        keyboard = b
        return
      }
      if (e.key === 'Enter' && b.el instanceof HTMLInputElement && b.el.type !== 'checkbox') {
        e.preventDefault()
        commit(b)
      }
      if (lifted && ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(e.key)) {
        e.preventDefault()
        cycle(e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1)
      }
    },
    { signal },
  )
  layer.addEventListener(
    'keyup',
    (e) => {
      if (modal || get(e)) e.stopPropagation()
      if (e.defaultPrevented || e.isComposing) return
      if (e.key === ' ' && get(e)?.el instanceof HTMLButtonElement) {
        e.preventDefault()
        const before = keyboard
        keyboard = undefined
        if (before && before === get(e)) activate(before)
      }
    },
    { signal },
  )
  layer.addEventListener(
    'focusout',
    () => {
      confirmation = keyboard = undefined
    },
    { signal },
  )
  const lost = () => {
    confirmation = keyboard = undefined
    if (press) {
      const b = press.binding
      cancelCapture()
      press = undefined
      cancel(b)
    }
    if (lifted) invalidate(lifted.item.key)
  }
  doc.defaultView?.addEventListener('blur', lost, { signal })

  function update(frame: UIFrame) {
    if (disposed) throw Error('ui.closed')
    validateFrame(frame)
    const current = active()
    const index = current ? order.indexOf(current) : -1
    const oldModal = modal
    modal = frame.items.findLast((i) => i.role === 'dialog')?.key
    const wanted = new Set(frame.items.map((i) => i.key))
    for (const [key, b] of entries)
      if (!wanted.has(key)) {
        invalidate(key)
        b.el.remove()
        entries.delete(key)
        metrics.removed++
      }
    const changes = modal !== oldModal
    if (changes) cancelCapture()
    if (changes) confirmation = keyboard = undefined
    if (changes && lifted) invalidate(lifted.item.key)
    order = frame.items.map((item, i) => {
      let b = entries.get(item.key)
      let changed = false
      if (b && bindingChanged(b.item, item)) {
        changed = true
        invalidate(item.key)
        if (b.el.localName !== tag(item)) {
          b.el.remove()
          entries.delete(item.key)
          metrics.removed++
          b = undefined
        }
      }
      if (!b) {
        const el = doc.createElement(tag(item))
        b = { item, el }
        el.id = 'everlight-' + owner + '-' + ++metrics.created
        entries.set(item.key, b)
        changed = true
      }
      const inert = !!modal && item.key !== modal && item.modal !== modal
      if (inert !== b.el.inert) b.el.inert = inert
      if (changed || !same(b.item, item)) {
        b.item = item
        paintElement(b.el, item, !!b.dirty, mirror)
        metrics.updated++
      }
      const at = layer.children.item(i)
      if (at !== b.el) layer.insertBefore(b.el, at)
      return b
    })
    layer.style.width = frame.width + 'px'
    layer.style.height = frame.height + 'px'
    layer.style.pointerEvents = modal ? 'auto' : mirror ? 'none' : ''
    layer.toggleAttribute('data-everlight-modal', !!modal)
    if (modal) {
      const dialog = entries.get(modal)!
      dialog.el.setAttribute(
        'aria-owns',
        order
          .filter((b) => b.item.modal === modal && b !== dialog)
          .map((b) => b.el.id)
          .join(' '),
      )
    }
    if (changes && oldModal && !wanted.has(oldModal)) {
      const key = focusStack.get(oldModal)
      focusStack.delete(oldModal)
      const resume = key && entries.get(key)
      if (resume && allowed(resume)) {
        resume.el.focus()
        return
      }
    }
    if (changes && modal) {
      focusStack.set(modal, current?.item.key)
      if (!cycle(1)) entries.get(modal)!.el.focus()
    } else if (current && active() !== current) {
      const near = [current, ...order.slice(index), ...order.slice(0, index).reverse()].find(allowed)
      near?.el.focus({ preventScroll: true })
    }
  }
  let previous: readonly boolean[] = []
  function pollPad(buttons: readonly { pressed: boolean }[]) {
    const next = buttons.map((b) => b.pressed)
    const mapping = [
      [0, 'accept'],
      [1, 'back'],
      [12, 'previous'],
      [13, 'next'],
      [14, 'left'],
      [15, 'right'],
    ] as const
    const edge = mapping.find(([i]) => next[i] && !previous[i])
    previous = next
    return edge ? pad(edge[1]) : false
  }
  return {
    element: layer,
    update,
    invalidate,
    consume,
    pad,
    pollPad,
    metrics,
    dispose() {
      if (disposed) return
      disposed = true
      abort.abort()
      layer.remove()
      press = lifted = keyboard = confirmation = undefined
      entries.clear()
      focusStack.clear()
      order = []
    },
  }
}
export { listWindow, type ListRow } from './virtual.js'
export { connectPages, type PageSource, type PageHost } from './page-host.js'
