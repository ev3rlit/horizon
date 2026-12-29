import assert from 'node:assert/strict'
import test from 'node:test'
import { Editor } from '../src/model/editor'
import { defineWorkspace } from '../src/model/workspace'
import { emptyNotes, openPackage, savePackage, saveV1 } from '../src/model/package'
import { materialCanvas } from '../src/panels/recipes'
import { materialPanels } from '../src/panels/material'
import { launchSheet } from '../src/panels/sheets'
import { defineWorld } from '../../engine/src/world'
import { config, deskFor, observation, presets, type MaterialDesk } from '../src/material-desk'
import { createMaterialGraph } from '@everlight/rendering/material'
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json'
import worldSource from '../../../examples/studio/worlds/01-boreal.json'
import moss from '../../../examples/rendering/materials/moss-wall.source.json'
import { familySource } from '../../../examples/rendering/materials/recipes'
import { finishes } from '../../../examples/rendering/materials/courtyard/surfaces'

const world = defineWorld(worldSource)
const launch = () =>
  launchSheet(
    { workspace: defineWorkspace(initial), notes: emptyNotes() },
    'canvas-1',
    materialCanvas,
    {},
    world,
  )
function setup(desk = launch().desk) {
  return new Editor(desk.workspace, world, async () => {}, undefined, desk.notes)
}
test('Each walkable surface opens on its editable node and returns the correct declaration after undo', () => {
  const editor = setup()
  try {
    const desk = deskFor(editor)
    for (const [id, spec] of Object.entries(finishes)) {
      assert.ok(desk.load(spec.source), id)
      desk.select(spec.focus)
      assert.equal(desk.call?.options.as, spec.focus, id)
      assert.equal(desk.graph.save().source.id, id)
      const original = desk.state.digest
      assert.ok(desk.set('wet', 'amount', 0.31), id)
      assert.notEqual(desk.state.digest, original, id)
      assert.equal(desk.graph.save().source.id, id)
      assert.ok(desk.undo(), id)
      assert.equal(desk.state.digest, original, id)
    }
  } finally {
    editor.instances.dispose()
  }
})
test('Material panels participate in ordinary canvas commands, independent pins, v2 persistence and layout undo', () => {
  const { desk, ids } = launch(),
    editor = setup(desk)
  try {
    const id = ids.get('preview')!
    assert.equal(editor.kind(id), 'material-preview')
    assert.ok(editor.configurePanel(id, { pin: 'paint', channel: 'roughness' }).ok)
    const other = editor.addTool('material-preview')
    assert.ok(other.ok)
    assert.equal(editor.propertiesOf(other.value).pin, undefined)
    assert.ok(editor.configurePanel(other.value, { pin: 'top', channel: 'normal' }).ok)
    assert.ok(editor.saveMaterials([{ path: '건물/외벽', data: '{}' }]).ok)
    assert.throws(() => saveV1(editor))
    const saved = openPackage(JSON.parse(JSON.stringify(savePackage(editor))))
    assert.equal(saved.notes.materials?.[0].path, '건물/외벽')
    assert.equal(saved.notes.tools.find((t) => t.id === id)?.properties?.pin, 'paint')
    assert.equal(saved.notes.tools.find((t) => t.id === other.value)?.properties?.channel, 'normal')
    assert.ok(editor.travelLayout('undo').ok)
    assert.equal('materials' in editor.notes, false)
    assert.ok(editor.travelLayout('redo').ok)
    assert.equal(editor.notes.materials?.length, 1)
  } finally {
    editor.instances.dispose()
  }
})
test('Direct node placement persists in workspace coordinates without changing the graph or bake', () => {
  const editor = setup()
  try {
    const desk = deskFor(editor)
    assert.ok(desk.load(createMaterialGraph(config).save()))
    assert.ok(desk.add('brick@1', {}, [-320.5, 16]))
    assert.ok(desk.add('crack@1'))
    assert.deepEqual(desk.layout.xy, { brick: [-320.5, 16] })
    const graph = desk.state
    const history = desk.history
    const old = desk.layout
    const point: [number, number] = [-96, -512]
    let evaluations = 0
    const schedule = desk.schedule
    desk.schedule = () => {
      evaluations++
    }
    desk.place(
      new Map([
        ['brick', point],
        ['crack', [176, -512]],
        ['missing', [0, 0]],
      ]),
    )
    desk.schedule = schedule
    point[0] = 300
    assert.deepEqual(desk.layout.xy, { brick: [-96, -512], crack: [176, -512] })
    assert.deepEqual(old.xy, { brick: [-320.5, 16] })
    assert.equal(desk.state, graph)
    assert.equal(evaluations, 0)
    assert.equal(desk.history, history)
    const accepted = desk.layout
    desk.place(
      new Map([
        ['brick', [300, 400]],
        ['crack', [Number.NaN, 0]],
      ]),
    )
    assert.equal(desk.layout, accepted)
    assert.equal(desk.add('moss@1', {}, [0, -1_000_001]), false)
    assert.equal(desk.state, graph)
    desk.saveAsset('벽/갈라진 벽돌')
    const restored = setup(openPackage(JSON.parse(JSON.stringify(savePackage(editor)))))
    try {
      const opened = deskFor(restored)
      assert.deepEqual(opened.layout.xy, desk.layout.xy)
      assert.equal(opened.state.digest, graph.digest)
      assert.ok(opened.load(desk.graph.save()))
      assert.deepEqual(opened.layout.xy, {})
    } finally {
      restored.instances.dispose()
    }
  } finally {
    editor.instances.dispose()
  }
})

test('The same call name on two finishes has independent positions after asset reload', () => {
  const editor = setup()
  try {
    const desk = deskFor(editor)
    const switchTo = (finish: string) =>
      desk.apply({ op: 'load', source: desk.state.source, finish, definitions: desk.state.definitions })
    assert.ok(desk.load(presets.peeling, 'concrete'))
    desk.place(new Map([['damage', [-128, 240]]]))
    assert.ok(switchTo('steel'))
    assert.deepEqual(desk.layout.xy, {})
    desk.place(new Map([['damage', [32, -60]]]))
    desk.saveAsset('공유/두 가지 마감')
    assert.ok(desk.load(moss))
    desk.loadAsset('공유/두 가지 마감')
    assert.equal(desk.state.finish, 'steel')
    assert.deepEqual(desk.layout.xy.damage, [32, -60])
    assert.ok(switchTo('concrete'))
    assert.deepEqual(desk.layout.xy.damage, [-128, 240])
    assert.ok(switchTo('steel'))
    assert.deepEqual(desk.layout.xy.damage, [32, -60])
  } finally {
    editor.instances.dispose()
  }
})

test('Renaming and deleting canvas nodes move their annotations with graph revisions', () => {
  const editor = setup()
  try {
    const desk = deskFor(editor)
    assert.ok(desk.load(createMaterialGraph(config).save()))
    assert.ok(desk.add('brick@1', {}, [-9, -81]))
    desk.layout.notes.brick = '외벽'
    desk.layout.groups.brick = '기초 재질'
    const before = desk.layout
    assert.equal(desk.apply({ op: 'rename', as: 'absent', name: 'base' }), false)
    assert.equal(desk.layout, before)
    assert.ok(
      desk.apply([
        { op: 'rename', as: 'brick', name: 'intermediate' },
        { op: 'rename', as: 'intermediate', name: 'base' },
      ]),
    )
    const renamed = { xy: { base: [-9, -81] }, notes: { base: '외벽' }, groups: { base: '기초 재질' } }
    assert.deepEqual(desk.layout, renamed)
    assert.ok(desk.undo())
    assert.deepEqual(desk.layout, before)
    assert.ok(desk.redo())
    assert.deepEqual(desk.layout, renamed)
    assert.ok(desk.apply({ op: 'remove', as: 'base' }))
    assert.deepEqual(desk.layout, { xy: {}, notes: {}, groups: {} })
    assert.ok(desk.undo())
    assert.deepEqual(desk.layout, renamed)
    assert.ok(
      desk.apply([
        { op: 'remove', as: 'base' },
        { op: 'add', as: 'base', use: 'brick@1', options: { widthM: 0.4 } },
      ]),
    )
    assert.deepEqual(desk.layout, { xy: {}, notes: {}, groups: {} })
  } finally {
    editor.instances.dispose()
  }
})

test('Project asset reuse imports only definitions and keeps graph selection scoped to an editor', () => {
  const a = setup(),
    b = setup()
  try {
    const left = deskFor(a),
      right = deskFor(b)
    assert.equal(left, deskFor(a))
    assert.notEqual(left, right)
    assert.ok(left.load(moss))
    assert.ok(
      left.apply({
        op: 'extract',
        as: 'growthLayer',
        use: 'MyMoss@1',
        calls: ['growth'],
        inputs: { coverage: { call: 'growth', input: 'amount', unit: 'ratio', min: 0, max: 1 } },
      }),
      left.message,
    )
    left.layout.notes.growthLayer = '홈과 모서리에만 배치'
    left.events = [{ kind: 'weather', tick: 1, rain: 0.3 }]
    left.favorites.add('MyMoss@1')
    left.saveAsset('벽/이끼')
    assert.equal(left.assets.length, 1, left.message)
    assert.equal(right.assets.length, 0)
    const restored = setup(openPackage(JSON.parse(JSON.stringify(savePackage(a)))))
    try {
      const next = deskFor(restored)
      assert.equal(next.state.digest, left.state.digest, next.message)
      assert.equal(next.layout.notes.growthLayer, left.layout.notes.growthLayer)
      assert.ok(next.favorites.has('MyMoss@1'))
      assert.deepEqual(next.events, left.events)
      for (const family of ['wood', 'rock'] as const) {
        assert.ok(next.load(familySource(family)))
        assert.ok(next.importFunctions('벽/이끼'), next.message)
        assert.equal(next.state.finish, family)
        assert.ok(next.add('number@1', { value: 0.8 }))
        assert.ok(next.add('MyMoss@1'))
        const layer = next.call!,
          socket = next.entry(layer.use)?.inputs.find((i) => i.kind === 'field')
        assert.ok(socket)
        assert.ok(next.connect(layer.options.as, socket.id, { ref: 'number' }), next.message)
        assert.equal(next.state.valid, true, JSON.stringify(next.state.issues))
        assert.equal(next.state.out?.ref, layer.options.as)
      }
    } finally {
      restored.instances.dispose()
    }
  } finally {
    a.instances.dispose()
    b.instances.dispose()
  }
})
test('A rejected asset cannot change an already open graph, all material tools register once', () => {
  const editor = setup()
  try {
    const d: MaterialDesk = deskFor(editor)
    const before = d.state
    assert.ok(editor.saveMaterials([{ path: '잘못된 파일', data: '{"file":null}' }]).ok)
    d.loadAsset('잘못된 파일')
    assert.equal(d.state, before)
    assert.ok(d.message)
    assert.equal(new Set(materialPanels.map((p) => p.id)).size, materialPanels.length)
    for (const panel of materialPanels) {
      const tool = editor.openToolTab(panel.id)
      assert.ok(tool.ok, panel.id)
      assert.equal(editor.definition(tool.value).renderer, 'material-author')
    }
    const blank = createMaterialGraph(config).save()
    assert.ok(d.load(blank))
    assert.deepEqual(d.selected, [])
    assert.ok(d.add('surface@1'))
    assert.equal(d.state.valid, true)
  } finally {
    editor.instances.dispose()
  }
})

test('Two fixed views stay on their own saved materials and return to live selection on release', () => {
  const editor = setup(),
    active = deskFor(editor)
  try {
    active.load(familySource('wood'))
    active.saveAsset('wood')
    active.load(familySource('rock'))
    active.saveAsset('rock')
    const a = observation(editor, 'left', 'wood'),
      b = observation(editor, 'right', 'rock')
    a.bind('weather.rain', 0.875)
    assert.equal(a.scope.read('weather.rain'), 0.875)
    assert.equal(b.scope.read('weather.rain'), 0)
    assert.equal(a.state.finish, 'wood')
    assert.equal(b.state.finish, 'rock')
    active.load(moss)
    assert.equal(observation(editor, 'left', 'wood'), a)
    assert.notEqual(active.state.digest, a.state.digest)
    assert.equal(observation(editor, 'left', ''), active)
    editor.instances.release('right')
    assert.notEqual(observation(editor, 'right', 'rock'), b)
  } finally {
    editor.instances.dispose()
  }
})

test('Winter response for the authored wall respects the selected revision and live snowfall', async () => {
  const { default: response } = await import(
    '../../../examples/rendering/materials/winter-wall.proposal.json',
    { with: { type: 'json' } }
  )
  const graph = createMaterialGraph({ ...config, source: moss })
  const before = graph.read()
  const review = graph.review(response)
  assert.ok(review.ok)
  assert.equal(graph.read(), before)
  assert.ok(review.value.after.valid, JSON.stringify(review.value.after.issues))
  assert.ok(graph.apply(review.value.proposal.commands, review.value.before.digest).ok)
  const at = (snow: number) => {
    const tile = graph.inspect('snowCap', 'value', {
      width: 24,
      height: 24,
      extentM: [0.35, 0.35],
      inputs: { 'weather.snow': snow, 'weather.rain': 0.2 },
    })
    assert.ok(tile.ok)
    return tile.value.planes[0]
  }
  assert.notDeepEqual(at(1), at(0))
  assert.equal(graph.review(response).ok, false)
  assert.ok(graph.undo().ok)
  assert.equal(graph.read().digest, before.digest)
})
