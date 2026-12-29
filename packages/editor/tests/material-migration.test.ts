import assert from 'node:assert/strict'
import test from 'node:test'
import { openPackage, savePackage } from '../src/model/package'
import { refs, type Canvas } from '../src/model/workspace'
import { CanvasLibrary } from '../src/panels/recipes'

function legacyPackage() {
  const names = ['library', 'assets', 'graph', 'declaration', 'issues', 'preview']
  const tabs = (...names: string[]) => ({
    kind: 'tabs' as const,
    active: 0,
    children: names.map((ref) => ({ ref })),
  })
  const board: Canvas = {
    kind: 'canvas',
    children: [
      { position: [0, 0], size: [274, 746], content: tabs('library', 'assets') },
      { position: [286, 0], size: [650, 746], content: tabs('graph', 'declaration', 'issues') },
      { position: [948, 0], size: [376, 746], content: tabs('preview') },
    ],
  }
  const asset = {
    file: { kind: 'material.graph', version: 1, finish: 'wall' },
    layout: {
      xy: { crack: [72, 40], moss: [340, 82] },
      notes: { crack: '균열' },
      groups: { moss: '이끼' },
    },
    inputs: { 'weather.rain': 0.4 },
    favorites: ['crack@1'],
  }
  return {
    kind: 'everlight.editor',
    version: 2,
    workspace: {
      version: 1,
      id: 'legacy',
      documents: { world: 'legacy.json' },
      objects: names.map((id) => ({
        id,
        kind: 'inspector',
        document: 'world',
        target: { kind: 'feature', id: 'unselected' },
      })),
      layout: board,
    },
    notes: {
      tools: names.map((id) => ({ id, kind: 'material-' + id, version: 1 })),
      bookmarks: [],
      links: [{ from: 'graph', to: 'preview', label: '바탕색' }],
      materials: [
        { path: '벽/이끼', data: JSON.stringify(asset) },
        { path: '미완성', data: '{' },
      ],
      origins: [
        {
          sheet: 'canvas-1',
          recipe: { id: 'materials', version: 1 },
          tools: names.map((id) => ({ id, local: id })),
        },
      ],
    },
  }
}

test('Opening a three-tile v2 package frees the board and translates saved positions only once', () => {
  const input = legacyPackage(),
    original = structuredClone(input)
  const next = openPackage(input)
  assert.deepEqual(input, original)
  const board = next.workspace.layout
  assert.ok('kind' in board && board.kind === 'canvas')
  assert.deepEqual(
    board.children.map((t) => t.position),
    [
      [0, 0],
      [1160, 0],
    ],
  )
  assert.deepEqual(refs(board), refs(original.workspace.layout))
  assert.equal(next.notes.tools.find((t) => t.id === 'graph')?.kind, 'material-docs')
  assert.deepEqual(
    next.notes.origins?.[0].tools,
    original.notes.origins[0].tools.filter((t) => t.local !== 'graph'),
  )
  assert.deepEqual(next.notes.links, original.notes.links)
  const asset = JSON.parse(original.notes.materials[0].data)
  asset.layout.xy = { crack: [358, 40], moss: [626, 82] }
  assert.deepEqual(JSON.parse(next.notes.materials![0].data), asset)
  assert.deepEqual(next.notes.materials![1], original.notes.materials[1])
  assert.deepEqual(openPackage(savePackage(next)), next)
})

test('A moved graph tool retains its custom location, slot and assets without bypassing validation', () => {
  const input = legacyPackage()
  input.workspace.layout.children[1].position = [42, -130]
  const next = openPackage(input)
  assert.deepEqual(next.workspace, input.workspace)
  assert.equal(next.notes.tools.find((t) => t.id === 'graph')?.kind, 'material-library')
  assert.deepEqual(next.notes.materials, input.notes.materials)
  input.notes.tools.find((t) => t.id === 'graph')!.version = 2
  assert.throws(() => openPackage(input))
})

test('Captured recipes continue to resolve the original graph slot without registering a graph panel', () => {
  const input = legacyPackage()
  const own = {
    kind: 'everlight.canvas',
    document: 'world',
    title: '보관한 캔버스',
    id: 'saved',
    version: 1,
    changes: [
      ...input.notes.tools.map((t) => ({
        kind: 'add',
        member: { id: t.id, panel: { id: t.kind, version: 1 } },
      })),
      { kind: 'arrange', layout: input.workspace.layout },
    ],
  }
  const { notes } = openPackage({ ...input, notes: { ...input.notes, recipes: [structuredClone(own)] } })
  const plan = new CanvasLibrary(notes.recipes).get(own)
  assert.equal(plan.members.find((m) => m.id === 'graph')?.panel.id, 'material-docs')
  assert.ok('kind' in plan.layout && plan.layout.kind === 'canvas' && plan.layout.children.length === 2)
})

test('An explicitly replaced graph retains its new renderer without a stale recipe member', () => {
  const input = legacyPackage()
  input.notes.tools.find((t) => t.id === 'graph')!.kind = 'material-quality'
  const next = openPackage(input)
  assert.deepEqual(next.notes.tools, input.notes.tools)
  assert.deepEqual(next.workspace, input.workspace)
  assert.ok(!next.notes.origins![0].tools.some((m) => m.local === 'graph'))
})

test('Derived materials recipes retain an inherited graph slot referenced by a saved layout', () => {
  const input = legacyPackage()
  const base = { id: 'materials', version: 1 }
  const layout = structuredClone(new CanvasLibrary().get(base).layout)
  assert.ok('kind' in layout && layout.kind === 'canvas')
  layout.children.push({ position: [220, 830], size: [360, 480], content: { ref: 'graph' } })
  const child = {
    kind: 'everlight.canvas',
    id: 'variant',
    version: 1,
    document: 'world',
    title: '파생 캔버스',
    base,
    changes: [{ kind: 'arrange', layout }],
  }
  const migrated = openPackage({ ...input, notes: { ...input.notes, recipes: [child] } })
  const plan = new CanvasLibrary(migrated.notes.recipes).get(child)
  assert.equal(plan.members.find((m) => m.id === 'graph')?.panel.id, 'material-docs')
  assert.deepEqual(plan.layout, layout)
  assert.deepEqual(openPackage(savePackage(migrated)), migrated)
})
