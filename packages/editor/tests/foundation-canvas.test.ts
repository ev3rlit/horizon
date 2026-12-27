import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  definePanel,
  derivePanel,
  editorPanels,
  exportKit,
  panelView,
  readKit,
  registerProjectTools,
  rowsOf,
  type PanelDefinition,
} from '@everlight/editor/project'
import type { Result } from 'everlight-engine/result'
import { defineWorld } from '../../engine/src/world'
import { Editor } from '../src/model/editor'
import { defineWorkspace } from '../src/model/workspace'
import { readControl } from '../src/panels/interaction'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import layout from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

const world = defineWorld(source)
function open(panels: PanelDefinition[] = []) {
  return new Editor(
    defineWorkspace(layout),
    world,
    async () => {},
    undefined,
    undefined,
    panels.length ? registerProjectTools([], panels) : undefined,
  )
}
function success<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function reopen(editor: Editor) {
  const next = open()
  const saved = editor.exportLayout()
  success(next.openLayout(JSON.parse(JSON.stringify(saved))))
  assert.deepEqual(next.exportLayout(), saved)
  assert.equal(next.game.revision, 0)
  assert.deepEqual(next.game.world, world)
  return next
}

// Expected inventory comes from the canvas tool picker, independently of the public map.
const tools = [
  'viewport',
  'inspector',
  'hierarchy',
  'assets',
  'declaration',
  'signals',
  'play',
  'terrain',
  'shader',
  'timeline',
  'rules',
  'ui',
  'profiler',
  'atmosphere',
  'rule-graph',
  'execution-trace',
  'execution-metrics',
  'runtime-inspector',
  'console',
  'problems',
  'game-hierarchy',
  'entity-inspector',
  'component-editor',
  'rule-editor',
  'reactive-context',
  'plan-review',
]
test('every built-in canvas tool has a publicly readable declaration', () => {
  assert.deepEqual(Object.keys(editorPanels).sort(), [...tools].sort())
  for (const id of tools) {
    const base = editorPanels[id]
    assert.equal(base.id, id)
    const rows = rowsOf(base).rows
    assert.ok(rows.length, id)
    if (id !== 'atmosphere' && id !== 'inspector') {
      assert.ok(rows.filter(({ item }) => item.kind === 'slot').length >= 2, id)
    }
  }
})

for (const id of tools) {
  test(
    id + ' · both project versions and a separate copy reopen on the original canvas and new tabs',
    () => {
      const base = editorPanels[id]
      const first = derivePanel(base, { id: 'team-' + id, title: '팀 ' + base.title })
      const next = derivePanel(first, { id: first.id, title: first.title, version: 2, size: [580, 460] })
      assert.deepEqual(first.derivedFrom, { id, version: base.version })
      assert.deepEqual(next.derivedFrom, { id: first.id, version: 1 })
      assert.deepEqual(rowsOf(next).rows, rowsOf(base).rows)
      assert.deepEqual(
        panelView(next).rows.map((row) => row.id),
        rowsOf(base).rows.map(({ item }) => item.id),
      )
      const kit = exportKit({ definitions: [first, next] })
      const received = readKit(JSON.parse(JSON.stringify(kit)))
      assert.deepEqual(received, kit)
      const editor = open(received.panels)
      const initial = editor.activeTab.id
      const placed = success(editor.addTool(first.id, [0, 730], 'original', 1))
      success(editor.layout([{ kind: 'duplicate', id: placed, as: 'copy' }]))
      const copy = editor.workspace.objects.find((t) => t.id === 'copy')!
      assert.equal(copy.kind, base.base)
      const pin =
        copy.kind === 'inspector' && copy.target.kind === 'selection' ? 'east-guard' : undefined
      success(editor.tab({ kind: 'transfer', tool: 'copy', pin }))
      const separate = editor.activeTab.id
      assert.notEqual(separate, initial)
      success(editor.tab({ kind: 'select', id: initial }))
      const latest = success(editor.openToolTab(first.id))
      assert.notEqual(editor.canvasOf(latest), initial)
      assert.notEqual(editor.canvasOf(latest), separate)

      const restored = reopen(editor)
      assert.equal(restored.canvasOf(placed), initial)
      assert.equal(restored.canvasOf('copy'), separate)
      assert.equal(restored.canvasOf(latest), editor.canvasOf(latest))
      for (const instance of [placed, 'copy', latest]) {
        assert.equal(restored.kind(instance), first.id)
        assert.equal(restored.renderer(instance), id === 'atmosphere' ? 'controls' : id)
        assert.deepEqual(restored.definition(instance), instance === latest ? next : first)
      }
      success(restored.tab({ kind: 'close', id: separate }))
      assert.deepEqual(restored.definition(placed), first)
      assert.deepEqual(restored.definition(latest), next)
    },
  )
}

test('a lightweight profiler reuses a project readout and moves a built-in section without changing the original', () => {
  const weather = definePanel({
    id: 'weather',
    title: '날씨',
    rows: [
      {
        id: 'clouds',
        label: '구름량',
        kind: 'value',
        binding: { source: 'parameter', field: 'environment.clouds' },
      },
    ],
  })
  const original = editorPanels.profiler
  const clouds = rowsOf(weather).rows[0].item
  const compact = derivePanel(
    original,
    { id: 'weather-profiler', title: '환경 진단' },
    { kind: 'remove', id: 'activity' },
    { kind: 'add', row: clouds },
  )
  const runtime = rowsOf(compact).rows.find((row) => row.item.id === 'runtime')!.item
  const reordered = derivePanel(
    compact,
    { id: compact.id, title: compact.title, version: 2 },
    { kind: 'remove', id: runtime.id },
    { kind: 'add', row: runtime },
  )
  const keys = (panel: PanelDefinition) => rowsOf(panel).rows.map(({ item }) => item.id)
  assert.deepEqual(keys(original), ['runtime', 'views', 'activity'])
  assert.deepEqual(keys(compact), ['runtime', 'views', 'clouds'])
  assert.deepEqual(keys(reordered), ['views', 'clouds', 'runtime'])

  // The composed version has all source steps. Its intermediate project definitions need not be installed.
  const editor = open([reordered])
  const id = success(editor.addTool(reordered.id))
  const next = reopen(editor)
  const panel = next.definition(id)
  assert.deepEqual(panel, reordered)
  const compiled = panelView(panel).rows
  assert.deepEqual(
    compiled.map((row) => row.id),
    keys(reordered),
  )
  assert.equal(readControl(next, id, panel, compiled[1]).value, String(world.environment.clouds))
})

test('project hierarchy and inspector variants preserve selection wiring separately from a pinned copy', () => {
  const tree = definePanel({
    from: editorPanels.hierarchy,
    id: 'structures',
    title: '구조물',
    rows: rowsOf(editorPanels.hierarchy)
      .rows.filter(({ item }) => item.id !== 'summary')
      .map(({ item }) => item),
  })
  const details = derivePanel(editorPanels.inspector, { id: 'sizes', title: '크기' })
  const editor = open([tree, details])
  const provider = success(editor.addTool(tree.id))
  const follower = success(editor.addTool(details.id))
  success(editor.layout([{ kind: 'duplicate', id: follower, as: 'fixed' }]))
  success(
    editor.layout([{ kind: 'target', id: 'fixed', target: { kind: 'feature', id: 'west-guard' } }]),
  )
  success(
    editor.wire({ from: { tool: provider, port: 'selection' }, to: { tool: follower, port: 'target' } }),
  )
  const next = reopen(editor)
  next.chooseFeature(provider, 'east-guard')
  assert.equal(next.target(follower), 'east-guard')
  assert.equal(next.target('fixed'), 'west-guard')
  next.beginCopy(provider)
  assert.equal(next.copies.get(provider)?.id, 'east-guard')
  next.input(follower, 'height', '512')
  assert.ok(!next.hasPending('fixed'))
  assert.equal(next.game.revision, 0)
})

test('independent play and UI copies keep their own selection and document instances', () => {
  const play = derivePanel(editorPanels.play, { id: 'preview', title: '재생' })
  const ui = derivePanel(editorPanels.ui, { id: 'overlay', title: '표시' })
  const editor = open([play, ui])
  const id = success(editor.addTool(play.id))
  const view = editor.workspace.objects.find((t) => t.id === id)
  assert.ok(view?.kind === 'viewport')
  assert.notEqual(view.selectionScope, 'scene')
  const first = success(editor.addTool(ui.id))
  success(editor.layout([{ kind: 'duplicate', id: first, as: 'second' }]))
  const restored = reopen(editor)
  const document = restored.widget(first)
  assert.notEqual(document, restored.widget('second'))
  success(restored.layout([{ kind: 'close', id: 'second' }]))
  assert.equal(restored.widget(first), document)
})
