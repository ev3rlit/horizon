import { graphValue, type MaterialGraphEntry } from '@everlight/rendering/material'
import { ref, type Call, type MaterialDesk } from './material-desk'
import type { Canvas } from './model/workspace'

export const materialNodeWidth = 178
export const headHeight = 54
export const rowHeight = 26
export const footerHeight = 30

type Rect = { x: number; y: number; w: number; h: number }
export type MaterialNode = Rect & {
  id: string
  call: Call
  entry: MaterialGraphEntry | undefined
  inputs: string[]
  outputs: string[]
}
export type MaterialEdge = {
  from: string
  port: string
  to: string
  input: string
  ax: number
  ay: number
  bx: number
  by: number
}

export function materialVisible(node: Rect, rect: Rect): boolean {
  return (
    node.x <= rect.x + rect.w &&
    node.x + node.w >= rect.x &&
    node.y <= rect.y + rect.h &&
    node.y + node.h >= rect.y
  )
}

type Link = { a: MaterialNode; output: number; b: MaterialNode; input: number }
const socketY = (row: number) => headHeight + (row + 0.5) * rowHeight

// Four columns fit between the two default tool groups. Subsequent bands
// continue down the same world plane. Pinning a node never moves its peers.
function arrange(nodes: MaterialNode[], links: Link[]) {
  const index = new Map(
    nodes.map((node) => [
      node,
      { rank: 0, remaining: 0, incoming: [] as Link[], outgoing: [] as Link[] },
    ]),
  )
  for (const link of links) {
    index.get(link.a)!.outgoing.push(link)
    const target = index.get(link.b)!
    target.incoming.push(link)
    target.remaining++
  }
  // Walk the dependencies once, including forward references in drafts.
  const queue = nodes.filter((node) => !index.get(node)!.remaining)
  for (const node of queue) {
    const source = index.get(node)!
    for (const { b } of source.outgoing) {
      const target = index.get(b)!
      target.rank = Math.max(target.rank, source.rank + 1)
      if (--target.remaining === 0) queue.push(b)
    }
  }
  const columns: MaterialNode[][] = []
  const isolated: MaterialNode[] = []
  for (const node of nodes) {
    const { incoming, outgoing, rank, remaining } = index.get(node)!
    if (!incoming.length && !outgoing.length) isolated.push(node)
    else (columns[remaining ? 0 : rank] ??= []).push(node)
  }
  const bottoms = [0, 0, 0, 0]
  function place(node: MaterialNode, col: number, desiredY: number) {
    node.x = 320 + col * (materialNodeWidth + 36)
    node.y = Math.max(bottoms[col], Math.round(desiredY))
    bottoms[col] = node.y + node.h + 48
  }
  for (let rank = 0; rank < columns.length; rank++) {
    const col = rank % bottoms.length
    if (rank && !col) bottoms.fill(Math.max(...bottoms) + 20)
    for (const node of columns[rank] ?? []) {
      const { incoming, remaining } = index.get(node)!
      let y = 0
      if (col && !remaining) {
        for (const { a, output, input } of incoming) y += a.y + socketY(output) - socketY(input)
        y /= incoming.length
      }
      place(node, col, y)
    }
  }
  for (const node of isolated) place(node, bottoms.indexOf(Math.min(...bottoms)), 0)
  const top = Math.max(32, Math.round((746 - (Math.max(...bottoms) - 48)) / 2))
  for (const node of nodes) node.y += top
}

/** A projection of the active finish. Camera and selection never enter the material declaration. */
export function materialGeometry(
  desk: Pick<MaterialDesk, 'state' | 'layout' | 'catalog'>,
  tiles: Canvas['children'] = [],
) {
  const catalog = new Map(desk.catalog.map((entry) => [entry.use, entry]))
  const sources = new Map<string, { node: MaterialNode; ports: Map<string, number> }>()
  const nodes: MaterialNode[] = desk.state.calls.map((call) => {
    const entry = catalog.get(call.use)
    const inputs = entry?.inputs.filter((p) => p.connectable).map((p) => p.id) ?? []
    const outputs = entry?.outputs.map((p) => p.id) ?? []
    const node = {
      id: call.options.as,
      call,
      entry,
      inputs,
      outputs,
      x: 0,
      y: 0,
      w: materialNodeWidth,
      h: headHeight + Math.max(1, inputs.length, outputs.length) * rowHeight + footerHeight,
    }
    sources.set(node.id, { node, ports: new Map(outputs.map((port, i) => [port, i])) })
    return node
  })
  const links: Link[] = []
  for (const b of nodes) {
    for (const [input, field] of b.inputs.entries()) {
      const reference = ref(graphValue(b.call.options, field))
      if (!reference) continue
      const source = sources.get(reference.ref)
      if (!source) continue
      // Match source resolution. Omission is unambiguous only for a single output.
      const port = reference.port ?? (source.ports.size === 1 ? source.node.outputs[0] : undefined)
      const output = port === undefined ? undefined : source.ports.get(port)
      if (output !== undefined) links.push({ a: source.node, output, b, input })
    }
  }
  arrange(nodes, links)
  // An existing world canvas may already have a viewport in the middle.
  // Open the automatic arrangement beside it, preserving all explicit positions.
  const obstructed = tiles.some(
    ({ position: [x, y], size: [w, h] }) => x < 1140 && x + w > 320 && y < 746 && y + h > 0,
  )
  const shift = obstructed ? Math.max(...tiles.map((t) => t.position[0] + t.size[0])) + 40 - 320 : 0
  for (const node of nodes) {
    node.x += shift
    if (Object.hasOwn(desk.layout.xy, node.id)) [node.x, node.y] = desk.layout.xy[node.id]
  }
  const edges: MaterialEdge[] = links.map(({ a, output, b, input }) => ({
    from: a.id,
    port: a.outputs[output],
    to: b.id,
    input: b.inputs[input],
    ax: a.x + a.w,
    ay: a.y + socketY(output),
    bx: b.x,
    by: b.y + socketY(input),
  }))
  return { nodes, edges }
}
