import { test } from 'node:test'
import assert from 'node:assert/strict'
import example from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import { changeWorkspace, defineWorkspace, refs, type Canvas, type Pair } from '../src/model/workspace'
import {
  alignTiles,
  centerOn,
  detail,
  fit,
  groupTiles,
  screenToWorld,
  spread,
  ungroupTile,
  zoom,
} from '../src/model/spatial'
import { Editor } from '../src/model/editor'
import { defineWorld } from '../../../src/engine/world'
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }

const ws = defineWorkspace(example),
  root = ws.layout as Canvas
test('zoom anchors screen position, panning clips tiles and find brings them back', () => {
  const size: Pair = [1440, 798],
    nav = fit(root, size)
  const p = screenToWorld(nav, 530, 292),
    next = zoom(nav, 1.6, 530, 292)
  assert.ok(Math.hypot(...screenToWorld(next, 530, 292).map((n, i) => n - p[i])) < 1e-8)
  const tile = root.children[1]
  assert.equal(detail(tile, nav, size), 'active')
  assert.equal(detail(tile, { ...nav, x: 3000 }, size), 'hidden')
  const far = zoom(nav, 0.3, 720, 399)
  assert.equal(detail(tile, far, size), 'overview')
  assert.equal(detail(tile, centerOn(tile, size), size), 'active')
  for (const [i, zoomBy] of [0.1, 1, 2, 3, 1.25, 0.3].entries()) {
    const point = screenToWorld(zoom(nav, zoomBy, i, 0), i, 0)
    assert.ok(Math.abs(point[0] - screenToWorld(nav, i, 0)[0]) < 0.001)
  }
})
test('nested canvases preserve both tool identities and relative coordinates under translation', () => {
  const nested = groupTiles(root, [0, 1])
  assert.deepEqual(refs(nested), ['view', 'pinned', 'following'])
  assert.equal(nested.children.length, 1)
  assert.deepEqual(ungroupTile(nested, 0), root)
  const [x, y] = nested.children[0].position
  nested.children[0].position = [x + 15, y - 38]
  const result = ungroupTile(nested, 0)
  assert.deepEqual(
    result.children.map((t) => t.position),
    [
      [15, -38],
      [999, -38],
    ],
  )
  assert.deepEqual(changeWorkspace(ws, [{ kind: 'layout', layout: nested }]).layout, nested)
  assert.throws(() => groupTiles(root, [0, 0]))
  assert.throws(() => groupTiles(root, [0, 7]))
  const grid = structuredClone(root)
  grid.children.push({
    ...structuredClone(root.children[1]),
    position: [1500, 730],
    content: { ref: 'more' },
  })
  assert.deepEqual(alignTiles(grid, [0, 2], 'top').children[2].position, [1500, 0])
  const sorted = spread(grid, [0, 1, 2], 'x')
  assert.equal(sorted.children[1].position[0] - 960, 1500 - sorted.children[1].position[0] - 360)
  assert.deepEqual(ws, example)
})
test('workspace-only bookmarks and notes round trip without a world edit and handle undo', () => {
  const e = new Editor(ws, defineWorld(world), async () => {
    assert.fail('no install')
  })
  const spot = { name: '두 첨탑', x: 90, y: -40, scale: 1.3 }
  assert.ok(e.annotate({ kind: 'bookmark', spot }).ok)
  assert.ok(e.annotate({ kind: 'explain', from: 'view', to: 'pinned', label: '동쪽 기준점' }).ok)
  const saved = e.exportLayout()
  assert.deepEqual(e.workspace, example)
  assert.equal(e.game.revision, 0)
  e.layout([{ kind: 'close', id: 'pinned' }])
  assert.equal(e.notes.links.length, 0)
  e.travelLayout('undo')
  assert.deepEqual(e.exportLayout(), saved)
  const other = new Editor(ws, defineWorld(world), async () => {})
  assert.ok(other.openLayout(JSON.parse(JSON.stringify(saved))).ok)
  assert.deepEqual(other.notes.bookmarks, [spot])
  assert.equal(other.notes.links[0].label, '동쪽 기준점')
  assert.ok(!other.annotate({ kind: 'explain', from: 'missing', to: 'pinned', label: 'unknown' }).ok)
  assert.ok(!other.annotate({ kind: 'bookmark', spot: { ...spot, scale: 0 } }).ok)
  assert.deepEqual(other.exportLayout(), saved)
  assert.ok(other.openLayout(example).ok)
  assert.deepEqual(other.exportLayout(), example)
})

import { dockZone, floatAt, floating, frameTool } from '../src/model/docking'
test('dock preview corresponds to the committed half or tab, including scaled layouts', () => {
  const area = { left: 100, top: 20, width: 600, height: 300 }
  assert.deepEqual(dockZone(area, 110, 180), { side: 'left', rect: { ...area, width: 300 } })
  assert.deepEqual(dockZone(area, 680, 200), { side: 'right', rect: { ...area, left: 400, width: 300 } })
  assert.deepEqual(dockZone(area, 390, 30), { side: 'top', rect: { ...area, height: 150 } })
  assert.deepEqual(dockZone(area, 490, 280), {
    side: 'bottom',
    rect: { ...area, height: 150, top: 170 },
  })
  assert.deepEqual(dockZone(area, 400, 160), { side: 'tab', rect: area })
  const nav = { x: -48, y: 32, scale: 1.5 }
  const { position, rect } = floatAt(nav, [440, 360], 380, 42, true)
  assert.deepEqual(position, [64, -16])
  assert.deepEqual(rect, { left: 48, top: 8, width: 660, height: 540 })
  assert.deepEqual(floatAt(nav, [440, 360], 380, 42, false).position, [65, -13])
  const split = changeWorkspace(ws, [
    {
      kind: 'layout',
      layout: {
        kind: 'split',
        axis: 'horizontal',
        ratio: 0.7,
        children: [{ ref: 'view' }, root.children[1].content],
      },
    },
  ])
  const desk = changeWorkspace(split, floating(split, 'pinned', [320, 360]))
  const outer = desk.layout as Canvas
  assert.deepEqual(refs(outer), ['view', 'following', 'pinned'])
  assert.deepEqual(outer.children[1].position, [984, 0])
  const framed = frameTool(outer, 'pinned', [1440, 800])!
  assert.equal(
    outer.children.every((t) => detail(t, framed, [1440, 800]) === 'active'),
    true,
  )
  assert.deepEqual(ws, example)
})
