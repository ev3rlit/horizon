import type { UI, UINode } from './schema.js'
export type Rect = Readonly<{ x: number; y: number; width: number; height: number }>
export type Placement = { node: UINode; rect: Rect }
export type DisplayItem = Placement & {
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
const height = (node: UINode): number => {
  if (node.kind === 'icon' || node.kind === 'text') return 22
  if (node.kind === 'progress') return 9
  if (node.kind === 'button') return 48
  const heights = node.children.map(height)
  const content = row(node)
    ? Math.max(0, ...heights)
    : heights.reduce((sum, h) => sum + h, 0) + gap(node) * Math.max(0, heights.length - 1)
  return content + inset(node) * 2
}
export const contains = (r: Rect, x: number, y: number) =>
  x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height

/** Layout happens only after a committed tree or viewport change. Commands
 * use logical pixels. The graphics adapter owns device-pixel conversion. */
export function arrange(tree: UI, width: number, heightPx: number, scale: number): Placement[] {
  const items: Placement[] = []
  const marginX = width * 0.05,
    marginY = heightPx * 0.05
  const offsets = new Map<string, number>()
  function place(node: UINode, x: number, y: number, w: number) {
    const h = height(node) * scale
    items.push({ node, rect: Object.freeze({ x, y, width: w, height: h }) })
    if (!('children' in node) || !node.children.length) return
    const p = inset(node) * scale,
      g = gap(node) * scale
    if (row(node)) {
      const pad = node.kind === 'button' ? 13 * scale : p
      const available = Math.max(0, w - 2 * pad - (node.children.length - 1) * g)
      const icons = node.children.filter((item) => item.kind === 'icon').length
      const icon = Math.min(22 * scale, available / node.children.length)
      const flex = (available - icons * icon) / Math.max(1, node.children.length - icons)
      let left = x + pad
      for (const child of node.children) {
        const size = child.kind === 'icon' ? icon : flex
        place(child, left, y + (h - height(child) * scale) / 2, size)
        left += size + g
      }
    } else {
      let top = y + p
      for (const child of node.children) {
        place(child, x + p, top, Math.max(0, w - 2 * p))
        top += height(child) * scale + g
      }
    }
  }
  for (const panel of tree) {
    if (panel.kind !== 'panel') continue
    const anchor = panel.anchor ?? 'top-right'
    const offset = offsets.get(anchor) ?? 0
    const w = Math.min((panel.width ?? 248) * scale, width - 2 * marginX)
    const h = height(panel) * scale
    const x = anchor.endsWith('right') ? width - marginX - w : marginX
    const y = anchor.startsWith('top') ? marginY + offset : heightPx - marginY - h - offset
    place(panel, x, y, w)
    offsets.set(anchor, offset + h + 12 * scale)
  }
  return items
}
