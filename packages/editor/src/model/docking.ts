import { canvasBounds, centerOn, fit, screenToWorld, verticalScale, type Navigation } from './spatial'
import type { Canvas, Pair, Side, Workspace, WorkspaceChange } from './workspace'
import { refs } from './workspace'

export const dockNames: Record<Side, string> = {
  left: '왼쪽',
  right: '오른쪽',
  top: '위',
  bottom: '아래',
  tab: '탭',
}
export type Bounds = { left: number; top: number; width: number; height: number }
export function dockZone(bounds: Bounds, x: number, y: number) {
  const { left, top, width, height } = bounds
  const dx = (x - left) / width,
    dy = (y - top) / height
  const distance = Math.min(dx, 1 - dx, dy, 1 - dy)
  const side: Side =
    distance > 0.24
      ? 'tab'
      : distance === dx
        ? 'left'
        : distance === dy
          ? 'top'
          : distance === 1 - dx
            ? 'right'
            : 'bottom'
  const rect = { ...bounds }
  if (side === 'left' || side === 'right') rect.width /= 2
  if (side === 'top' || side === 'bottom') rect.height /= 2
  if (side === 'right') rect.left += rect.width
  if (side === 'bottom') rect.top += rect.height
  return { side, rect }
}
export function floating(ws: Workspace, id: string, size: Pair, position?: Pair): WorkspaceChange[] {
  const { layout } = ws
  const existing = 'kind' in layout && layout.kind === 'canvas'
  const canvas: Canvas = existing
    ? layout
    : { kind: 'canvas', children: [{ position: [0, 0], size: [960, 640], content: layout }] }
  const { left, top, width } = canvasBounds(canvas)
  const commands: WorkspaceChange[] = existing ? [] : [{ kind: 'layout', layout: canvas }]
  commands.push({ kind: 'float', id, size, position: position ?? [left + width + 24, top] })
  return commands
}
export function floatAt(nav: Navigation, size: Pair, x: number, y: number, snap: boolean) {
  const [sx, sy] = screenToWorld(nav, x, y),
    step = snap ? 8 : 1
  const position: Pair = [
    Math.round((sx - size[0] / 2) / step) * step,
    Math.round((sy - 20) / step) * step,
  ]
  return {
    position,
    rect: {
      left: nav.x + position[0] * nav.scale,
      top: nav.y + position[1] * verticalScale(nav),
      width: size[0] * nav.scale,
      height: size[1] * verticalScale(nav),
    },
  }
}
// Show the new tool with its closest neighbor if both remain readable.
export function frameTool(canvas: Canvas, id: string, size: Pair) {
  const tile = canvas.children.find((t) => refs(t.content).includes(id))
  if (!tile) return
  const distance = (t: typeof tile) =>
    Math.hypot(
      t.position[0] + t.size[0] / 2 - tile.position[0] - tile.size[0] / 2,
      t.position[1] + t.size[1] / 2 - tile.position[1] - tile.size[1] / 2,
    )
  const closest = canvas.children.filter((t) => t !== tile).sort((a, b) => distance(a) - distance(b))[0]
  if (closest) {
    const pair = fit({ kind: 'canvas', children: [closest, tile] }, size)
    if (pair.scale >= 0.81) return pair
  }
  return centerOn(tile, size)
}
