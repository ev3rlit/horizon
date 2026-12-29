import type { Canvas, Pair } from './workspace'
import { reject } from './edit'
export const minScale = 1e-6
export type Navigation = { x: number; y: number; scale: number; scaleY?: number }
export const verticalScale = (nav: Navigation) => nav.scaleY ?? nav.scale
export type PlaneItem = { id: string; label: string; position: Pair; size: Pair }
type Bounds = { kind: 'canvas'; children: Pick<PlaneItem, 'position' | 'size'>[] }
export function canvasBounds(layout: Bounds) {
  if (!layout.children.length) return { left: 0, top: 0, width: 0, height: 0 }
  const left = Math.min(...layout.children.map((t) => t.position[0]))
  const top = Math.min(...layout.children.map((t) => t.position[1]))
  const width = Math.max(...layout.children.map((t) => t.position[0] + t.size[0])) - left
  const height = Math.max(...layout.children.map((t) => t.position[1] + t.size[1])) - top
  return { left, top, width, height }
}
export function fit(layout: Bounds, [w, h]: Pair): Navigation {
  if (!layout.children.length) return { x: 0, y: 0, scale: 1 }
  const { left, top, width, height } = canvasBounds(layout)
  const scale = Math.min(
    1.4,
    Math.max(minScale, Math.min(Math.max(1, w - 72) / width, Math.max(1, h - 72) / height)),
  )
  return {
    scale,
    x: Math.round((w - width * scale) / 2 - left * scale),
    y: Math.round((h - height * scale) / 2 - top * scale),
  }
}
// A row of docked work areas can use the height of a split editor. Only
// their boxes adapt. Text, pointer coordinates and the camera stay isotropic.
// Arbitrary spatial arrangements always preserve the aspect of the board.
export function fitGroup(layout: Canvas, size: Pair): Navigation {
  const { left, top, width, height } = canvasBounds(layout)
  const [w, h] = size
  if (width < 1 || height < 1 || !layout.children.every((t) => t.position[1] === top))
    return fit(layout, size)
  const scale = Math.min(1.2, (w - 40) / width),
    scaleY = Math.min(1.16, (h - 40) / height)
  if (scale < 0.4 || scaleY < 0.36) return fit(layout, size)
  return {
    scale,
    scaleY,
    x: Math.round((w - width * scale) / 2 - left * scale),
    y: Math.round((h - height * scaleY) / 2 - top * scaleY),
  }
}
export function zoom(nav: Navigation, factor: number, x: number, y: number): Navigation {
  const scale = Math.min(3, Math.max(minScale, nav.scale * factor))
  const ratio = scale / nav.scale
  return {
    scale,
    ...(nav.scaleY && { scaleY: nav.scaleY * ratio }),
    x: x - (x - nav.x) * ratio,
    y: y - (y - nav.y) * ratio,
  }
}

type Tile = Canvas['children'][number]
export function screenToWorld({ x, y, scale, scaleY }: Navigation, sx: number, sy: number): Pair {
  return [(sx - x) / scale, (sy - y) / (scaleY ?? scale)]
}
export function centerOn(tile: Pick<Tile, 'position' | 'size'>, [w, h]: Pair): Navigation {
  const scale = Math.max(0.5, Math.min(1.2, (w - 64) / tile.size[0], (h - 64) / tile.size[1]))
  return {
    scale,
    x: w / 2 - scale * (tile.position[0] + tile.size[0] / 2),
    y: h / 2 - scale * (tile.position[1] + tile.size[1] / 2),
  }
}
export function detail(tile: Tile, nav: Navigation, [w, h]: Pair) {
  const x = nav.x + nav.scale * tile.position[0],
    y = nav.y + verticalScale(nav) * tile.position[1]
  if (x > w || y > h || x + nav.scale * tile.size[0] < 0 || y + verticalScale(nav) * tile.size[1] < 0)
    return 'hidden'
  return nav.scale < (nav.scaleY ? 0.4 : 0.46) ? 'overview' : 'active'
}
export function inRect(canvas: Canvas, a: Pair, b: Pair) {
  return canvas.children.flatMap(({ position: p, size: s }, index) =>
    [0, 1].every((i) => p[i] <= Math.max(a[i], b[i]) && p[i] + s[i] >= Math.min(a[i], b[i]))
      ? [index]
      : [],
  )
}

function checked(canvas: Canvas, indices: number[]) {
  if (
    indices.length < 2 ||
    new Set(indices).size !== indices.length ||
    indices.some((i) => !Number.isInteger(i) || !canvas.children[i])
  )
    reject('canvas.selection', ['layout'], '서로 다른 영역을 두 개 이상 선택하세요.')
  return [...indices].sort((a, b) => a - b)
}
export function groupTiles(canvas: Canvas, indices: number[]): Canvas {
  const order = checked(canvas, indices)
  const group: Canvas = {
    kind: 'canvas',
    children: order.map((i) => structuredClone(canvas.children[i])),
  }
  const { left, top, width, height } = canvasBounds(group)
  for (const tile of group.children) tile.position = [tile.position[0] - left, tile.position[1] - top]
  const tile: Tile = { position: [left, top], size: [width + 64, height + 64], content: group }
  return {
    kind: 'canvas',
    children: canvas.children.flatMap((item, i) =>
      i === order[0] ? [tile] : order.includes(i) ? [] : [item],
    ),
  }
}
export function ungroupTile(canvas: Canvas, index: number): Canvas {
  const tile = canvas.children[index]
  if (!tile || !('kind' in tile.content) || tile.content.kind !== 'canvas')
    reject('canvas.group', ['layout', index], '중첩 캔버스를 선택하세요.')
  const children = [...canvas.children]
  children.splice(
    index,
    1,
    ...tile.content.children.map((t) => ({
      ...t,
      position: [tile.position[0] + t.position[0], tile.position[1] + t.position[1]] as Pair,
    })),
  )
  return { kind: 'canvas', children }
}
export function alignTiles(canvas: Canvas, indices: number[], edge: 'left' | 'top') {
  const next = structuredClone(canvas)
  const items = checked(canvas, indices).map((i) => next.children[i])
  const axis = edge === 'left' ? 0 : 1
  const pos = Math.min(...items.map((t) => t.position[axis]))
  items.forEach((t) => (t.position[axis] = pos))
  return next
}
export function spread(canvas: Canvas, indices: number[], axis: 'x' | 'y') {
  const next = structuredClone(canvas)
  const i = axis === 'x' ? 0 : 1
  const items = checked(canvas, indices)
    .map((n) => next.children[n])
    .sort((a, b) => a.position[i] - b.position[i])
  const last = items.at(-1)!
  const width = last.position[i] + last.size[i] - items[0].position[i]
  const gap = (width - items.reduce((s, t) => s + t.size[i], 0)) / (items.length - 1)
  for (let n = 1; n < items.length - 1; n++) {
    const prev = items[n - 1]
    items[n].position[i] = prev.position[i] + prev.size[i] + gap
  }
  return next
}
