import assert from 'node:assert/strict'
import test from 'node:test'
import { createMaterialGraph } from '@everlight/rendering/material'
import moss from '../../../examples/rendering/materials/moss-wall.source.json'
import { config, presets, type Call } from '../src/material-desk'
import {
  headHeight,
  materialGeometry,
  materialNodeWidth,
  materialVisible,
  rowHeight,
} from '../src/material-spatial'

const wall = createMaterialGraph({ ...config, source: presets.wall })
const desk = {
  state: wall.read(),
  catalog: wall.catalog(),
  layout: { xy: {}, groups: {}, notes: {} },
}
const calls = (calls: Call[]) => materialGeometry({ ...desk, state: { ...desk.state, calls } })

test('Canvas geometry projects the original wall onto the same plane as the tools', () => {
  const { nodes, edges } = materialGeometry(desk)
  assert.deepEqual(
    nodes.map((n) => n.id),
    ['base', 'top', 'paint', 'skin', 'rain'],
  )
  assert.deepEqual(
    nodes.map((n) => n.x),
    [320, 320, 534, 748, 962],
  )
  assert.ok(nodes.every((n) => n.x > 298 && n.x + n.w < 1150 && n.y >= 0 && n.y + n.h <= 746))
  assert.equal(edges.length, 4)
  const [base, top, paint, skin] = nodes
  assert.deepEqual(paint.inputs, ['from'])
  assert.deepEqual(skin.inputs, ['below', 'top'])
  assert.deepEqual(base.outputs, ['value'])
  assert.equal(base.y, paint.y)
  assert.ok(top.y > base.y + base.h)
  assert.deepEqual(
    edges.find((e) => e.from === 'top'),
    {
      from: 'top',
      port: 'value',
      to: 'skin',
      input: 'top',
      ax: top.x + materialNodeWidth,
      ay: top.y + headHeight + rowHeight / 2,
      bx: skin.x,
      by: skin.y + headHeight + rowHeight * 1.5,
    },
  )
})

test('Saved negative positions move just that node and the matching endpoints', () => {
  const before = materialGeometry(desk)
  const layout = { ...desk.layout, xy: { paint: [-901, -404] as [number, number] } }
  const next = materialGeometry({ ...desk, layout })
  assert.equal(next.nodes[2].x, -901)
  assert.equal(next.nodes[2].y, -404)
  assert.equal(next.edges[0].bx, -901)
  assert.equal(next.edges[1].ay, -404 + headHeight + rowHeight / 2)
  assert.deepEqual(
    next.nodes.filter((n) => n.id !== 'paint'),
    before.nodes.filter((n) => n.id !== 'paint'),
  )
  assert.deepEqual(materialGeometry(desk), before)
})

test('The moss graph uses named outputs, wraps below the first band and has no overlapping nodes', () => {
  const graph = createMaterialGraph({ ...config, source: moss })
  const { nodes, edges } = materialGeometry({ ...desk, state: graph.read() })
  assert.equal(edges.length, 13)
  const blocks = nodes[0]
  const mask = edges.find((e) => e.to === 'clay')!
  assert.equal(mask.port, 'cellId')
  assert.equal(mask.ay, blocks.y + headHeight + 2.5 * rowHeight)
  const cracks = nodes.find((n) => n.id === 'cracks')!
  assert.equal(cracks.x, blocks.x)
  assert.ok(cracks.y > blocks.y + blocks.h)
  for (const [i, node] of nodes.entries()) {
    assert.ok(node.y + node.h <= 746)
    for (const other of nodes.slice(i + 1)) assert.equal(materialVisible(node, other), false)
  }
})

test('Forward references, draft cycles, missing sockets and tuple fields remain inspectable', () => {
  const graph = calls([
    { use: 'tone@1', options: { as: 'paint', from: { ref: 'base' } } },
    { use: 'cast@1', options: { as: 'base' } },
    { use: 'tone@1', options: { as: 'missing', from: { ref: 'gone' } } },
    { use: 'crack@1', options: { as: 'cracks', from: { ref: 'paint' } } },
    { use: 'tone@1', options: { as: 'ambiguous', from: { ref: 'cracks' } } },
    { use: 'tone@1', options: { as: 'loop', from: { ref: 'loop' } } },
    { use: 'unknown@1', options: { as: 'unknown' } },
  ])
  assert.equal(graph.nodes.length, 7)
  assert.ok(graph.nodes[0].x > graph.nodes[1].x)
  assert.equal(graph.nodes[6].entry, undefined)
  assert.deepEqual(
    graph.edges.map((e) => e.to),
    ['paint', 'cracks', 'loop'],
  )
  assert.ok(graph.nodes.every((n) => Number.isFinite(n.y)))
  const pair = desk.catalog.find((fn) => fn.inputs.some((i) => i.connectable && i.id.endsWith('.0')))!
  const field = pair.inputs.find((i) => i.connectable && i.id.endsWith('.0'))!.id
  const tuple = calls([
    { use: 'number@1', options: { as: 'value' } },
    { use: pair.use, options: { as: 'dest', [field.slice(0, -2)]: [{ ref: 'value' }] } },
  ])
  assert.equal(tuple.edges[0].input, field)
})

test('A 10,000-node chain projects without recursive walks and clips against the camera bounds', () => {
  const chain = Array.from({ length: 10000 }, (_, i) => ({
    use: 'tone@1',
    options: { as: 'paint' + i, from: { ref: 'paint' + (i - 1) } },
  }))
  const { nodes, edges } = calls(chain)
  assert.equal(edges.length, 9999)
  assert.equal(nodes.length, 10000)
  const view = { x: 0, y: 0, w: 1530, h: 750 }
  const visible = nodes.filter((n) => materialVisible(n, view))
  assert.ok(visible.length >= 4 && visible.length < 30)
  assert.ok(nodes.every((n) => n.x > 298 && n.x + n.w < 1150))
  assert.equal(materialVisible(nodes.at(-1)!, view), false)
  assert.equal(materialVisible(nodes.at(-1)!, nodes.at(-1)!), true)
})

test('Existing world tools do not obscure automatic placement or move pinned functions', () => {
  const tiles = [
    {
      position: [0, 0] as [number, number],
      size: [960, 640] as [number, number],
      content: { ref: 'view' },
    },
  ]
  const layout = { ...desk.layout, xy: { paint: [-450, 37] as [number, number] } }
  const { nodes, edges } = materialGeometry({ ...desk, layout }, tiles)
  assert.ok(nodes.every((n) => (n.id === 'paint' ? n.x === -450 : n.x >= 1000)))
  assert.equal(edges.find((e) => e.to === 'paint')!.bx, -450)
})
