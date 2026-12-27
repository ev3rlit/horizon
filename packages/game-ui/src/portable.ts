/** @module Project a portable view into the common screen-space host interface. */
import type { ViewNode, UISession, Fields } from 'everlight-engine/ui'
import type { UIFrame, UIItem } from './frame.js'
import type { UIEvent } from './dom.js'
import { validateFrame } from './web-elements.js'
export type { UIFrame, UIItem }
type Box = [number, number, number, number]
const record = (v: unknown): Fields => (v !== null && typeof v === 'object' ? (v as Fields) : {})
function finite(n: unknown, fallback: number) {
  if (n === undefined) return fallback
  if (typeof n !== 'number' || !Number.isFinite(n)) throw RangeError('ui.bounds')
  return n
}
function intersect([x, y, w, h]: Box, [a, b, c, d]: Box): Box {
  return [
    Math.max(x, a),
    Math.max(y, b),
    Math.max(0, Math.min(x + w, a + c) - Math.max(x, a)),
    Math.max(0, Math.min(y + h, b + d) - Math.max(y, b)),
  ]
}
export type LayoutOptions = {
  rtl?: boolean
  scroll?: Readonly<Record<string, number>>
  message?: (key: string, values: Fields) => string
  measure?: (text: string, font: string, width: number) => number
  arrange?: (name: string, children: readonly ViewNode[], box: Box) => readonly Box[]
}
/** Keep hit geometry and drawing in the same clipped logical coordinates. */
export function layoutFrame(
  root: ViewNode | null,
  width: number,
  height: number,
  options: LayoutOptions = {},
): UIFrame {
  const items: UIItem[] = []
  const label = (v: unknown) =>
    v === undefined
      ? undefined
      : typeof v === 'object' && v
        ? (options.message?.(String(record(v).key), record(record(v).args)) ?? String(record(v).key))
        : String(v)
  function visit(node: ViewNode, box: Box, clip: Box, parent: Fields, dialog?: string) {
    const p = node.props
    if (p.hidden) return
    const style = { ...parent, ...record(p.style) }
    const layout = record(p.layout)
    let [x, y, w, h] = box
    const inset = (v: unknown) => {
      const amount = finite(v, 0)
      if (amount < 0) throw RangeError('ui.padding')
      x += amount
      y += amount
      w = Math.max(0, w - 2 * amount)
      h = Math.max(0, h - 2 * amount)
    }
    let region: Box | undefined
    const bounds = record(p.bounds)
    x += finite(bounds.x, 0)
    y += finite(bounds.y, 0)
    w = finite(bounds.width, w)
    h = finite(bounds.height, h)
    for (const d of (p.decorations ?? []) as Fields[]) {
      if (d.input) region = [x, y, w, h]
      inset(d.padding)
      if (d.clip) clip = intersect(clip, [x, y, w, h])
    }
    const color = String(style.color ?? '#202731')
    if (p.role === 'dialog') dialog = node.key
    const type = node.kind === 'control' || (p.role && node.kind === 'group') ? 'control' : node.kind
    if (['rect', 'text', 'control', 'image', 'icon'].includes(type)) {
      const [left, top, cw, ch] = region ?? [x, y, w, h]
      const coverage = finite(p.coverage, 1)
      if (coverage < 0 || coverage > 1) throw RangeError('ui.range')
      const item: UIItem = {
        kind: type as UIItem['kind'],
        key: node.key,
        x: left + (options.rtl ? cw * (1 - coverage) : 0),
        y: top,
        width: cw * coverage,
        height: ch,
        color,
        clip,
        role: p.role as string | undefined,
        name: label(p.name),
        text: label(p.text),
        font: String(style.font ?? '15px system-ui'),
        generation: node.generation,
        action: node.generation ? node.key : undefined,
        modal: dialog,
      }
      for (const k of [
        'src',
        'step',
        'min',
        'max',
        'disabled',
        'description',
        'choices',
        'draggable',
        'value',
      ] as const)
        if (p[k] !== undefined) Object.assign(item, { [k]: p[k] })
      if (Array.isArray(p.points)) item.points = p.points.map(([a, b]) => [x + a, y + b])
      if (item.text) item.baseline = y + Math.min(h, finite(style.baseline, h * 0.7))
      if (node.kind === 'control' && !item.action && p.role !== 'dialog' && p.role !== 'meter')
        item.disabled = true
      items.push(item)
    }
    if (type === 'provider') throw Error('ui.unsupported: use a registered provider host')
    inset(layout.padding)
    if (p.clip || layout.clip || layout.scroll) clip = intersect(clip, [x, y, w, h])
    const list = node.children,
      n = list.length
    if (!n) return
    const horizontal = layout.axis === 'inline',
      gap = finite(layout.gap, 0)
    if (gap < 0) throw RangeError('ui.gap')
    const columns =
      layout.kind === 'grid'
        ? Math.max(1, Math.floor((w + gap) / Math.max(1, finite(layout.minWidth, 120) + gap)))
        : horizontal
          ? n
          : 1
    const rows = Math.ceil(n / columns)
    const colWidth = Math.max(0, (w - gap * (columns - 1)) / columns)
    const rowHeight = finite(layout.rowHeight, Math.max(0, (h - gap * (rows - 1)) / rows))
    const scroll = layout.scroll
      ? Math.max(0, Math.min(options.scroll?.[node.key] ?? 0, rows * (rowHeight + gap) - gap - h))
      : 0
    const boxes =
      layout.kind === 'custom' ? options.arrange?.(String(layout.name), list, [x, y, w, h]) : undefined
    if (layout.kind === 'custom' && boxes?.length !== n) throw Error('ui.unsupported')
    let offset = 0
    list.forEach((child, i) => {
      const column = options.rtl ? columns - 1 - (i % columns) : i % columns
      const slot: Box =
        boxes?.[i] ??
        (layout.kind === 'grid' || layout.kind === 'distribute'
          ? [
              x + column * (colWidth + gap),
              y + Math.floor(i / columns) * (rowHeight + gap) - scroll,
              colWidth,
              rowHeight,
            ]
          : [x, y, w, h])
      if (layout.kind === 'flow') {
        const text = label(child.props.text) ?? ''
        const height = options.measure?.(text, String(style.font ?? '15px system-ui'), w) ?? rowHeight
        slot[1] += offset - scroll
        slot[3] = height
        offset += height + gap
      }
      if (layout.scroll && (slot[1] + slot[3] <= clip[1] || slot[1] >= clip[1] + clip[3])) return
      visit(child, slot, clip, style, dialog)
    })
  }
  if (root) visit(root, [0, 0, width, height], [0, 0, width, height], {})
  const frame = { items, width, height }
  validateFrame(frame)
  return frame
}

/** Route only the current event to its owning session. A commit carries the last valid sample. */
export function forwardInput(session: UISession, action: string, event: UIEvent) {
  const data: Fields = {}
  if (event.value !== undefined) data.value = event.value
  if (event.target !== undefined) data.target = event.target
  return session.dispatch(action, event.kind, data)
}
