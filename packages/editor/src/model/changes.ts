import { allSheets, deckOf } from './canvases'
import type { Desk } from './package'
import type { Layout } from './workspace'

// A file remembers its active tabs. Merely looking at another page or
// switching a docked tool does not require an export before leaving.
function placement(node: Layout): Layout {
  if ('ref' in node) return node
  if (node.kind === 'canvas')
    return {
      ...node,
      children: node.children.map((tile) => ({ ...tile, content: placement(tile.content) })),
    }
  if (node.kind === 'tabs') return { ...node, active: 0, children: node.children.map(placement) }
  return { ...node, children: [placement(node.children[0]), placement(node.children[1])] }
}
export function checkpoint(desk: Desk) {
  const { workspace, notes } = desk
  const tabs = allSheets(deckOf(desk)).map(({ id, title }) => ({ id, title }))
  return { workspace: { ...workspace, layout: placement(workspace.layout) }, notes: { ...notes, tabs } }
}
