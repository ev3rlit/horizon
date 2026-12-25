import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { Editor } from '../src/model/editor'
import { defineWorld } from '../../../src/engine/world'
import { defineWorkspace, refs } from '../src/model/workspace'
import { openPackage, saveV1 } from '../src/model/package'
import { scopeOf } from '../src/model/canvases'
import {
  CanvasLibrary,
  worldCanvas,
  gameplay,
  compareTowers,
  towers,
  compose,
  derive,
  transform,
  standalone,
  keyOf,
  type Recipe,
} from '../src/panels/recipes'
import { captureSheet, launchSheet } from '../src/panels/sheets'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
const setup = () => new Editor(defineWorkspace(reference), defineWorld(source), async () => {})
const targets = { east: 'east-guard', west: 'west-guard' }
test('C1 and C2 - two canvas recipes compose, serialize and compose again without mutating the factory', () => {
  const bytes = JSON.stringify(worldCanvas)
  const copy = derive(worldCanvas, 'pair', '두 관점')
  const batched = compose(...compareTowers.map(transform))(copy)
  const inOrder = compareTowers.reduce((state, c) => transform(c)(state), copy)
  assert.deepEqual(batched, inOrder)
  const tabbed = transform({
    kind: 'arrange',
    layout: {
      kind: 'tabs',
      active: 1,
      children: ['view', 'east', 'following', 'west'].map((ref) => ({ ref })),
    },
  })(derive(batched, 'focus', '탭 비교'))
  for (const item of [JSON.parse(JSON.stringify(batched)), parse(stringify(batched))]) {
    const library = new CanvasLibrary([item, tabbed])
    assert.deepEqual(library.get(item), library.get(towers))
    const saved = standalone(library.get(tabbed), 'snapshot', '독립')
    assert.ok(!saved.base)
    assert.deepEqual(new CanvasLibrary([saved]).get(saved), library.get(tabbed))
    assert.deepEqual(
      library.get(gameplay).members.map((t) => t.panel.id),
      [
        'game-hierarchy',
        'viewport',
        'entity-inspector',
        'rule-editor',
        'runtime-inspector',
        'console',
        'problems',
      ],
    )
  }
  assert.equal(JSON.stringify(worldCanvas), bytes)
})
test('C3 and C5 - scopes and concrete pins belong to instances, not the shared source', () => {
  const e = setup()
  const open = launchSheet(e, e.activeTab.id, towers, targets, e.game.world)
  assert.ok(e.openLayout({ kind: 'everlight.editor', version: 2, ...open.desk }).ok)
  e.focusTab(open.sheet)
  assert.equal(e.target(open.ids.get('west')!), targets.west)
  assert.equal(e.target(open.ids.get('east')!), targets.east)
  const snapshot = captureSheet(e, open.sheet, 'my-pair', '첨탑 연구', towers)
  assert.deepEqual(snapshot.targets, targets)
  assert.deepEqual(snapshot.recipe.base, { id: 'towers', version: 1 })
  assert.ok(!JSON.stringify(snapshot.recipe).includes('east-guard'))
  assert.ok(e.installLibrary([], [snapshot.recipe]).ok)
  const second = launchSheet(
    e,
    open.sheet,
    snapshot.recipe,
    { west: targets.east, east: targets.west },
    e.game.world,
  )
  assert.ok(e.openLayout({ kind: 'everlight.editor', version: 2, ...second.desk }).ok)
  assert.equal(e.target(second.ids.get('west')!), targets.east)
  const viewport = scopeOf(e, open.sheet).objects.find((t) => t.kind === 'viewport')!
  assert.ok(viewport.kind === 'viewport')
  const other = e.target(second.ids.get('following')!)
  const selected = other === targets.east ? targets.west : targets.east
  e.select(viewport.selectionScope, selected)
  assert.equal(e.target(open.ids.get('following')!), selected)
  assert.equal(e.target(second.ids.get('following')!), other)
  assert.deepEqual(openPackage(JSON.parse(JSON.stringify(e.exportLayout()))).notes, e.notes)
  assert.throws(() => saveV1(e))
  assert.equal(e.game.revision, 0)
  assert.ok(e.travelLayout('undo').ok)
  assert.ok(!refs(e.workspace.layout).includes(second.ids.get('west')!))
  assert.equal(e.notes.recipes?.length, 1)
})
test('C4 - dependency, target, extension, layout and graph failures do not install a partial result', () => {
  const e = setup(),
    before = JSON.stringify(e.exportLayout())
  const a = derive(worldCanvas, 'loop-a', 'A')
  const b = derive(a, 'loop-b', 'B')
  const invalid: Recipe[][] = [
    [{ ...a, base: keyOf(b) }, b],
    [{ ...a, base: { id: 'world', version: 9 } }],
    [a, a],
    [transform({ kind: 'add', member: { id: 'view', panel: { id: 'viewport', version: 1 } } })(a)],
    [transform({ kind: 'override', id: 'view', patch: { panel: { id: 'unknown', version: 1 } } })(a)],
    [transform({ kind: 'remove', id: 'view' })(a)],
    [
      transform({
        kind: 'arrange',
        layout: { kind: 'tabs', active: 1, children: [{ ref: 'view' }, { ref: 'view' }] },
      })(a),
    ],
    [
      transform({
        kind: 'bind',
        wire: { from: { tool: 'following', port: 'target' }, to: { tool: 'view', port: 'selection' } },
      })(a),
    ],
  ]
  for (const entries of invalid) {
    const result = e.installLibrary([], entries)
    assert.ok(!result.ok)
    assert.ok(result.error.path.length)
    assert.equal(JSON.stringify(e.exportLayout()), before)
  }
  assert.throws(() =>
    launchSheet(e, e.activeTab.id, towers, { ...targets, west: 'missing' }, e.game.world),
  )
  assert.throws(() => launchSheet(e, e.activeTab.id, towers, {}, e.game.world))
  assert.equal(e.layoutRevision, 0)
  assert.equal(e.game.revision, 0)
})
