/** @module Canvas painting with native accessible inputs in the same logical coordinates. */
import { mountElements, type UIFrame, type UIOptions } from './dom.js'
import { validateFrame } from './web-elements.js'

export type CanvasOptions = UIOptions & {
  pixelRatio?: number
  /** Images are resolved by the owning project, not fetched from declarations. */
  image?: (id: string) => CanvasImageSource | undefined
}

/** Resolve all required images before drawing any part of the new frame. */
export function paintCanvas(ctx: CanvasRenderingContext2D, frame: UIFrame, options: CanvasOptions = {}) {
  validateFrame(frame)
  const ratio = options.pixelRatio ?? 1
  if (!Number.isFinite(ratio) || ratio <= 0) throw RangeError('ui.pixelRatio')
  const resources = new Map<string, CanvasImageSource>()
  for (const item of frame.items) {
    if (item.kind !== 'image') continue
    const source = item.src && options.image?.(item.src)
    if (!source) throw Error('ui.image')
    resources.set(item.key, source)
  }
  const w = Math.round(frame.width * ratio),
    h = Math.round(frame.height * ratio)
  if (ctx.canvas.width !== w) ctx.canvas.width = w
  if (ctx.canvas.height !== h) ctx.canvas.height = h
  ctx.save()
  try {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, frame.width, frame.height)
    for (const item of frame.items) {
      // Native controls are also the input-method bridge. Do not paint a second label under them.
      if (item.kind === 'control' || item.action) continue
      ctx.save()
      try {
        const { x, y, width, height, color, clip } = item
        if (clip) {
          ctx.beginPath()
          ctx.rect(...clip)
          ctx.clip()
        }
        ctx.fillStyle = color
        if (item.kind === 'text') {
          ctx.font = item.font ?? '16px sans-serif'
          ctx.textBaseline = 'alphabetic'
          ctx.direction = options.dir ?? 'ltr'
          ctx.fillText(
            item.text ?? '',
            options.dir === 'rtl' ? x + width : x,
            item.baseline ?? y + height,
          )
        } else if (item.kind === 'icon' && item.points?.length) {
          ctx.beginPath()
          item.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
          ctx.closePath()
          ctx.fill()
        } else if (item.kind === 'image') ctx.drawImage(resources.get(item.key)!, x, y, width, height)
        else ctx.fillRect(x, y, width, height)
      } finally {
        ctx.restore()
      }
    }
  } finally {
    ctx.restore()
  }
}

/** Mount an attached Canvas 2D surface and release its companion controls together. */
export function mountCanvas(canvas: HTMLCanvasElement, options: CanvasOptions = {}) {
  const parent = canvas.parentElement
  if (!parent) throw Error('ui.detached')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('ui.unsupported')
  const doc = canvas.ownerDocument
  const wrapper = doc.createElement('div')
  const original = {
    width: canvas.style.width,
    height: canvas.style.height,
    hidden: canvas.getAttribute('aria-hidden'),
  }
  wrapper.style.position = 'relative'
  parent.insertBefore(wrapper, canvas)
  wrapper.append(canvas)
  canvas.setAttribute('aria-hidden', 'true')
  const host = mountElements(wrapper, options, true)
  host.element.style.inset = '0'
  let closed = false
  return {
    ...host,
    update(frame: UIFrame) {
      if (closed) throw Error('ui.closed')
      paintCanvas(ctx, frame, options)
      wrapper.style.width = canvas.style.width = frame.width + 'px'
      wrapper.style.height = canvas.style.height = frame.height + 'px'
      host.update(frame)
    },
    dispose() {
      if (closed) return
      closed = true
      host.dispose()
      canvas.style.width = original.width
      canvas.style.height = original.height
      if (original.hidden === null) canvas.removeAttribute('aria-hidden')
      else canvas.setAttribute('aria-hidden', original.hidden)
      if (canvas.parentElement === wrapper) wrapper.replaceWith(canvas)
      else wrapper.remove()
    },
  }
}
