import { sameData } from '../../../engine/src/declarations'
// The CLI workspace subpath is not installed in this checkout. Keep the
// dependency here so a packaged browser export can replace this source import.
export {
  changeWorkspace,
  defineWorkspace,
  layoutVersion,
  workspaceEditSchema,
  workspaceSchema,
  type Workspace,
  type WorkspaceChange,
  type Layout,
  type Tool,
} from '../../../cli/src/layout.js'

import type { Layout, Workspace, WorkspaceChange } from '../../../cli/src/layout.js'

export type Canvas = Extract<Layout, { kind: 'canvas' }>
export type Pair = [number, number]
export type Mode = 'canvas' | 'tabs' | 'split'
export type Side = Extract<WorkspaceChange, { kind: 'dock' }>['side']

export function nextPosition(board: Canvas): Pair {
  if (!board.children.length) return [0, 0]
  return [Math.max(...board.children.map((t) => t.position[0] + t.size[0])) + 24, 0]
}
export function refs(node: Layout): string[] {
  if ('ref' in node) return [node.ref]
  return node.kind === 'canvas'
    ? node.children.flatMap((t) => refs(t.content))
    : node.children.flatMap(refs)
}
export function mapAt(root: Layout, path: readonly number[], apply: (part: Layout) => Layout): Layout {
  if (!path.length) return apply(root)
  const copy = structuredClone(root)
  let node = copy
  for (const [depth, i] of path.entries()) {
    if ('ref' in node || !Number.isInteger(i) || !node.children[i]) throw Error('없는 배치 경로입니다.')
    const last = depth === path.length - 1
    if (node.kind === 'canvas') {
      const tile = node.children[i]
      if (last) tile.content = apply(tile.content)
      node = tile.content
    } else {
      if (last) node.children[i] = apply(node.children[i])
      node = node.children[i]
    }
  }
  return copy
}
export function arrange(ws: Workspace, mode: Mode, restore?: Canvas): WorkspaceChange {
  const focus = ws.objects.find((t) => t.kind === 'viewport') ?? ws.objects[0]
  if (!focus) return { kind: 'layout', layout: { kind: 'canvas', children: [] } }
  const left = { ref: focus.id }
  const other = ws.objects.filter((t) => t !== focus).map((t) => ({ ref: t.id }))
  const tabs = (children: Layout[]): Layout => ({ kind: 'tabs', active: 0, children })
  const side: Layout =
    other.length < 2
      ? other[0]
      : {
          kind: 'split',
          axis: 'vertical',
          ratio: 0.5,
          children: [other[0], other.length === 2 ? other[1] : tabs(other.slice(1))],
        }
  const tiles: Canvas['children'] = [{ position: [0, 0], size: [960, 640], content: left }]
  if (side) tiles.push({ position: [984, 0], size: [360, 640], content: side })
  const ids = ws.objects.map((t) => t.id).sort()
  const matched = restore && sameData(refs(restore).sort(), ids)
  const layout: Layout =
    mode === 'canvas'
      ? matched
        ? restore
        : { kind: 'canvas', children: tiles }
      : mode === 'tabs'
        ? tabs([left, ...other])
        : side
          ? { kind: 'split', axis: 'horizontal', ratio: 0.71, children: [left, side] }
          : left
  return { kind: 'layout', layout }
}
