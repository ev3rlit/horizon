import test from 'node:test'
import assert from 'node:assert/strict'
import {
  defineTool,
  definePanel,
  derivePanel,
  exportKit,
  readKit,
  rowsOf,
  deriveInspector,
  registerProjectTools,
  structureInspector,
} from '@everlight/editor/project'
import { Editor } from '../src/model/editor'
import { defineWorkspace } from '../src/model/workspace'
import { PanelRegistry } from '../src/model/registry'
import { inspectStructure } from '../src/panels/inspection-view'
import { defineWorld } from '../../engine/src/world'
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import example from '../../../docs/features/semantic-spatial-interface/v3/evidence/inspector/inspector.editor.json' with { type: 'json' }
import layout from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

const identity = { id: 'towercheck', title: '구조물 점검', version: 1 }
const custom = deriveInspector(
  structureInspector,
  identity,
  {
    kind: 'replace',
    row: {
      id: 'height',
      label: '탑 높이',
      kind: 'number',
      binding: { source: 'feature', field: 'height' },
    },
  },
  {
    kind: 'add',
    row: {
      id: 'value-1',
      label: '구름 밀도',
      kind: 'value',
      binding: { source: 'parameter', field: 'environment.clouds' },
    },
  },
)
const scene = defineWorld(world)
const tower = scene.architecture.features.find((f) => f.id === 'west-guard')!
const bridge = scene.architecture.features.find((f) => f.kind === 'viaduct')!

test('the public inspector declaration survives distribution, further composition and reordering', () => {
  assert.equal(rowsOf(structureInspector).rows[0].item.label, '높이')
  const saved = readKit(JSON.parse(JSON.stringify(exportKit({ definitions: [custom] })))).panels[0]
  assert.deepEqual(saved, custom)
  const next = deriveInspector(saved, { ...identity, version: 2 }, { kind: 'remove', id: 'value-1' })
  assert.deepEqual(next.derivedFrom, { id: custom.id, version: 1 })
  const registry = new PanelRegistry([next])
  assert.equal(
    rowsOf(registry.get(custom.id)).rows.some((r) => r.item.id === 'value-1'),
    false,
  )
  const first = rowsOf(saved).rows[0].item
  const reordered = deriveInspector(
    saved,
    { ...identity, id: 'reordered' },
    { kind: 'remove', id: first.id },
    { kind: 'add', row: first },
  )
  assert.equal(rowsOf(reordered).rows[0].item.id, 'radius')
  assert.equal(rowsOf(reordered).rows.at(-1)?.item.id, 'height')
  assert.equal(rowsOf(custom).rows[0].item.id, 'height')
})

test('Foundation projects compatible fields only and routes each instance through its own ports', () => {
  const first = inspectStructure(custom, tower, scene)
  const second = inspectStructure(custom, bridge, scene)
  const field = first.rows.find((r) => r.label === '탑 높이')!
  assert.equal(field.node.props.value, 470)
  assert.equal(first.change(field.node, 512), 'height')
  assert.throws(() => first.change(field.node, 1e9))
  const clouds = first.rows.find((r) => r.label === '구름 밀도')!
  assert.equal(clouds.node.props.text, '0.47')
  assert.equal(clouds.property, undefined)
  assert.throws(() => first.change(clouds.node, 1))
  assert.equal(first.activate(first.move), 'move')
  assert.equal(first.activate(first.focus), 'focus')
  first.dispose()
  assert.equal(
    second.rows.some((r) => r.label === '탑 높이'),
    false,
  )
  assert.equal(
    second.rows.some((r) => r.property === 'spans'),
    true,
  )
  assert.equal(second.activate(second.focus), 'focus')
  second.dispose()
  const single = deriveInspector(
    structureInspector,
    identity,
    ...rowsOf(structureInspector)
      .rows.slice(1)
      .map(({ item }) => ({ kind: 'remove' as const, id: item.id })),
  )
  const empty = inspectStructure(single, bridge, scene)
  assert.equal(empty.rows.length, 0)
  empty.dispose()
})

test('registered inspectors use canvas selection, document history and isolated drafts', async () => {
  const tools = registerProjectTools([], [custom])
  const editor = new Editor(defineWorkspace(layout), scene, async () => {}, undefined, undefined, tools)
  editor.select('scene', 'west-guard')
  const id = 'towercheck-1'
  assert.equal(editor.addTool(custom.id).ok, true)
  assert.equal(editor.target(id), 'west-guard')
  assert.equal(editor.definition(id).presentation, 'inspector')
  editor.input(id, 'height', '512')
  assert.equal(editor.drafts.has('following'), false)
  editor.select('scene', 'east-guard')
  assert.equal((await editor.commit(id)).ok, true)
  const value = (name: string) => editor.game.world.architecture.features.find((f) => f.id === name)
  assert.deepEqual(value('west-guard'), { ...tower, height: 512 })
  assert.equal(editor.target(id), 'east-guard')
  assert.deepEqual(
    value('east-guard'),
    scene.architecture.features.find((f) => f.id === 'east-guard'),
  )
  assert.equal((await editor.travelGame('undo')).ok, true)
  assert.deepEqual(value('west-guard'), tower)
  assert.equal((await editor.travelGame('redo')).ok, true)
  assert.equal(editor.beginMotion(id).ok, true)
  editor.moveAxis(id, 0, '125')
  assert.equal(editor.motions.has('following'), false)
  editor.discard(id)
  assert.equal(editor.layout([{ kind: 'duplicate', id, as: 'copy' }]).ok, true)
  assert.deepEqual(editor.definition('copy'), custom)
})

test('a copied inspector cannot request new writes, replace builtins or bypass its input contract', () => {
  assert.throws(() =>
    deriveInspector(structureInspector, identity, {
      kind: 'add',
      row: {
        id: 'sky',
        label: '구름',
        kind: 'number',
        binding: { source: 'parameter', field: 'environment.clouds' },
      },
    }),
  )
  assert.throws(() => registerProjectTools([], [{ ...custom, inputs: [] }]))
  assert.throws(() => registerProjectTools([], [{ ...custom, id: 'inspector' }]))
  assert.throws(() => registerProjectTools([], [{ ...custom, commands: [] }]))
  for (const base of [structureInspector, custom]) {
    const next = derivePanel(base, { id: 'copy', title: '사본' })
    assert.deepEqual(next, deriveInspector(base, { id: 'copy', title: '사본', version: 1 }))
    assert.throws(() => derivePanel(base, { id: 'copy', title: '사본', inputs: ['entity'] }))
    assert.throws(
      () =>
        definePanel({
          id: 'bad',
          title: '중첩',
          dependencies: [custom],
          rows: [
            { id: 'child', kind: 'panel', label: '내부', panel: { id: base.id, version: base.version } },
          ],
        }),
      /컨트롤로 구성된 패널/,
    )
  }
})

test('mixed registrations keep the world-free project canvas menu executable', () => {
  const component = defineTool({ id: 'counter', title: '계수기', component: () => null })
  const tools = registerProjectTools([component], [custom])
  assert.deepEqual(
    tools.definitions.map((p) => tools.get(p.id, p.version)),
    [component],
  )
  assert.deepEqual(
    tools.editorLibrary.definitions.map((p) => p.id),
    ['counter', custom.id],
  )
})

test('the saved Boreal layout opens in a fresh editor without preregistration or world changes', () => {
  const editor = new Editor(defineWorkspace(layout), scene, async () => {})
  assert.equal(editor.openLayout(example).ok, true)
  editor.select('scene', 'east-guard')
  assert.equal(editor.target('following'), 'east-guard')
  const id = 'towercheck-1'
  assert.equal(editor.target(id), 'west-guard')
  const panel = editor.definition(id)
  assert.deepEqual(panel, custom)
  assert.deepEqual(panel.derivedFrom, { id: structureInspector.id, version: structureInspector.version })
  const view = inspectStructure(panel, tower, editor.game.world)
  assert.equal(view.rows.find((r) => r.label === '탑 높이')?.node.props.value, 470)
  assert.equal(view.rows.find((r) => r.label === '구름 밀도')?.node.props.text, '0.47')
  assert.deepEqual(editor.game.world, scene)
  assert.equal(editor.game.revision, 0)
  view.dispose()
})
