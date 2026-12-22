import type { UI, UINode } from './schema.js'
import {
  projectWidget,
  textLayout,
  type MeasureText,
  type Presentation,
  type TextLines,
} from './presentation.js'
export type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
export type Placement = { node: UINode; rect: Rect }
export type DisplayItem = Placement & {
  inButton?: boolean
  typography?: TextLines
  text?: string
  ratio?: number
  radians?: number
  focused?: boolean
  hovered?: boolean
  pressed?: boolean
}
const inset = (node: UINode) =>
  node.kind === 'panel' ? (node.padding ?? 10) : node.kind === 'stack' ? (node.padding ?? 0) : 0
const gap = (node: UINode) =>
  node.kind === 'button' ? 10 : node.kind === 'panel' || node.kind === 'stack' ? (node.gap ?? 10) : 0
const row = (node: UINode) =>
  node.kind === 'button' || (node.kind === 'stack' && node.direction === 'horizontal')
export const contains = (r: Rect, x: number, y: number) =>
  x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height

/** Layout happens only after a committed tree or viewport change. Commands
 * use logical pixels. The graphics adapter owns device-pixel conversion. */
export function arrange(
  tree: UI,
  width: number,
  heightPx: number,
  scale: number,
  frame?: Presentation,
  measure?: MeasureText,
  embedded = false,
): DisplayItem[] {
  const items: DisplayItem[] = []
  const marginX = embedded ? 0 : width * 0.05,
    marginY = embedded ? 0 : heightPx * 0.05
  const offsets = new Map<string, number>()
  const wrap = frame && textLayout(frame, measure)
  type Box = { node: UINode; w: number; h: number; typography?: TextLines; children: Box[] }
  function measureBox(source: UINode, w: number): Box {
    const node = projectWidget(source, frame)
    const typography = node.kind === 'text' ? wrap?.(node, w, scale) : undefined
    if (!('children' in node)) {
      const h = typography
        ? Math.max(1, typography.lines.length) * typography.lineHeight
        : (node.kind === 'progress' ? 9 : 22) * scale
      return { node, w, h, typography, children: [] }
    }
    const p = inset(node) * scale,
      g = gap(node) * scale
    const gaps = Math.max(0, node.children.length - 1) * g
    const pad = node.kind === 'button' ? 13 * scale : p
    const available = Math.max(0, w - 2 * pad - gaps)
    const icons = node.children.filter((child) => child.kind === 'icon').length
    const icon = Math.min(22 * scale, available / Math.max(1, node.children.length))
    const flex = (available - icons * icon) / Math.max(1, node.children.length - icons)
    const children = node.children.map((child) =>
      measureBox(child, row(node) ? (child.kind === 'icon' ? icon : flex) : Math.max(0, w - 2 * p)),
    )
    const content = row(node)
      ? Math.max(0, ...children.map((child) => child.h))
      : children.reduce((n, child) => n + child.h, gaps)
    const h =
      node.kind === 'button' ? Math.max(48 * scale, frame ? content + 20 * scale : 0) : content + 2 * p
    return { node, w, h, children }
  }
  function place(box: Box, x: number, y: number, inButton = false) {
    const { node, w, h, typography, children } = box
    items.push({
      node,
      rect: Object.freeze({ x, y, width: w, height: h }),
      ...(typography && { typography }),
      ...(frame && inButton && { inButton }),
    })
    const p = inset(node) * scale,
      g = gap(node) * scale
    if (row(node)) {
      let offset = node.kind === 'button' ? 13 * scale : p
      for (const child of children) {
        place(
          child,
          frame?.direction === 'rtl' ? x + w - offset - child.w : x + offset,
          y + (h - child.h) / 2,
          inButton || node.kind === 'button',
        )
        offset += child.w + g
      }
    } else {
      let top = y + p
      for (const child of children) {
        place(child, x + p, top, inButton)
        top += child.h + g
      }
    }
  }
  for (const panel of tree) {
    if (panel.kind !== 'panel') continue
    const anchor = panel.anchor ?? 'top-right'
    const offset = offsets.get(anchor) ?? 0
    const w = Math.min((panel.width ?? 248) * scale, width - 2 * marginX)
    const box = measureBox(panel, w)
    const h = box.h
    const x = anchor.endsWith('right') ? width - marginX - w : marginX
    const y = anchor.startsWith('top') ? marginY + offset : heightPx - marginY - h - offset
    place(box, x, y)
    offsets.set(anchor, offset + h + 12 * scale)
  }
  return items
}
