import test from 'node:test'
import assert from 'node:assert/strict'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { definePanel, derivePanel, rowsOf, propertyPanel, type Control } from '@everlight/editor/project'
import { entityTarget } from '../src/panels/game-tools'
import { runButton, readControl } from '../src/panels/interaction'
import { defineWorld } from '../../engine/src/world'
import { EngineFault } from '../../engine/src/result'
import * as dsl from '../../engine/src/composition/dsl'
import world from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import layout from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
const setup = () => {
  const unit = (id: string) =>
    dsl.entity(
      id,
      dsl.component('Hull', 100),
      dsl.rule('collision', dsl.when(dsl.event('impact'), dsl.increment('Hull', -20))),
    )
  return new Editor(
    defineWorkspace(layout),
    defineWorld({ ...world, simulation: { game: dsl.game(unit('Skiff'), unit('Raft')), bindings: [] } }),
    async () => {},
  )
}
const rows: Control[] = [
  {
    kind: 'number',
    id: 'initial',
    label: '초기값',
    binding: { source: 'initial', component: 'Hull', input: 'subject' },
  },
  {
    kind: 'value',
    id: 'current',
    label: '현재',
    binding: { source: 'runtime', component: 'Hull', input: 'subject' },
  },
  {
    kind: 'progress',
    id: 'gauge',
    label: '게이지',
    min: 0,
    max: 100,
    binding: { source: 'runtime', component: 'Hull', input: 'subject' },
  },
  {
    kind: 'button',
    id: 'action',
    label: '충돌',
    binding: { source: 'event', field: 'impact', input: 'subject' },
  },
  { kind: 'button', id: 'reset', label: '다시', binding: { source: 'restart' } },
]
const hull = (...extra: Control[]) =>
  definePanel({
    id: 'hull',
    title: '선체',
    inputs: ['subject'],
    rows: [...rows, ...extra],
  })

test('invalid bindings preserve the source and grouping only changes a new declaration', () => {
  const e = setup()
  const original = hull()
  const copy = { id: 'grouped', title: '계측' }
  assert.throws(
    () =>
      derivePanel(original, copy, {
        kind: 'replace',
        row: { ...rows[0], binding: { source: 'runtime', component: 'Hull', input: 'subject' } },
      }),
    (error) => error instanceof EngineFault && error.data.code === 'control.readonly',
  )
  assert.equal(rowsOf(original).rows[0].item.binding?.source, 'initial')
  const grouped = derivePanel(
    original,
    copy,
    { kind: 'add', row: { id: 'gauges', kind: 'tabs', label: '수치' } },
    { kind: 'replace', row: { ...rows[2], parent: 'gauges' } },
  )
  assert.equal(rowsOf(grouped).rows[2].item.parent, 'gauges')
  const second = derivePanel(
    grouped,
    { ...copy, version: 2 },
    { kind: 'add', row: { id: 'mirror', kind: 'tabs', label: '비교' } },
    { kind: 'add', row: { ...rows[2], id: 'second', parent: 'mirror' } },
  )
  assert.equal(rowsOf(second).rows.filter(({ item }) => item.kind === 'tabs').length, 2)
  assert.throws(
    () => derivePanel(second, { ...copy, version: 3 }, { kind: 'remove', id: 'mirror' }),
    /상위 그룹/,
  )
  const final = derivePanel(
    second,
    { ...copy, version: 3 },
    { kind: 'remove', id: 'second' },
    { kind: 'remove', id: 'mirror' },
  )
  assert.deepEqual(
    rowsOf(final).rows.map(({ item }) => item),
    rowsOf(grouped).rows.map(({ item }) => item),
  )
  assert.equal(e.game.revision, 0)
  assert.equal(e.layoutRevision, 0)
  assert.ok(!e.history.peek('undo'))
})
test('reordered controls, inline dependencies, versions and cycles share one registry', () => {
  const e = setup()
  const clouds = rowsOf(propertyPanel).rows[1].item
  const def = derivePanel(
    propertyPanel,
    { id: 'sky', title: '대기' },
    { kind: 'replace', row: { ...clouds, label: '운량', width: 7, height: 72 } },
  )
  assert.deepEqual(rowsOf(def).steps.at(-1)?.previous, ['parts', 1])
  assert.notEqual(rowsOf(propertyPanel).rows[1].item.label, '운량')
  const updated = rowsOf(def).rows[1].item
  const rebuilt = derivePanel(
    def,
    { id: def.id, title: def.title, version: 2 },
    { kind: 'remove', id: updated.id },
    { kind: 'add', row: updated },
  )
  assert.deepEqual(
    rowsOf(rebuilt).rows.map(({ item }) => item.id),
    ['weather', 'haze', 'elevation', 'zenith', 'clouds'],
  )
  assert.deepEqual(rowsOf(rebuilt).rows.at(-1)?.item, updated)
  const one = hull()
  assert.ok(e.installPanels([one]).ok)
  const child = {
    kind: 'panel' as const,
    id: 'nested',
    panel: { id: 'hull', version: 1 },
    label: '결합',
  }
  const parent = definePanel({ id: 'parent', title: '상위', rows: [child], dependencies: [one] })
  assert.equal(parent.inputs[0].id, 'subject')
  assert.ok(e.installPanels([parent]).ok)
  assert.throws(() => hull(child), /순환|자기/)
  const cycle = (id: string, target: string) => ({
    ...parent,
    id,
    dependencies: [{ id: target, version: 1 }],
    parts: [{ kind: 'add', row: { ...child, panel: { id: target, version: 1 } } }],
  })
  assert.ok(!e.installPanels([cycle('one', 'two'), cycle('two', 'one')]).ok)
  assert.ok(!e.installPanels([cycle('a', 'viewport')]).ok)
  assert.equal(e.notes.definitions?.length, 2)
})
test('shared declarations create isolated calls. Preview and lost targets cannot dispatch', () => {
  const e = setup(),
    panel = hull()
  assert.ok(e.installPanels([panel]).ok)
  const a = e.addTool('hull'),
    b = e.addTool('hull')
  assert.ok(a.ok && b.ok)
  e.configurePanel(a.value, { subject: 'Skiff' })
  e.configurePanel(b.value, { subject: 'Raft' })
  assert.equal(entityTarget(e, b.value, 'subject'), 'Raft')
  assert.ok(e.playback.command(e.game, { kind: 'start' }).ok)
  assert.equal(readControl(e, a.value, panel, rows[0]).info.value, 100)
  assert.ok(!runButton(e, a.value, panel, rows[3], true).ok)
  assert.equal(e.playback.metrics().inputs, 0)
  assert.ok(runButton(e, a.value, panel, rows[3]).ok)
  assert.equal(e.playback.metrics().inputs, 1)
  assert.equal(readControl(e, a.value, panel, rows[1]).info.value, 80)
  assert.equal(readControl(e, b.value, panel, rows[1]).info.value, 100)
  assert.equal(readControl(e, a.value, panel, rows[0]).info.value, 100)
  e.configurePanel(a.value, { subject: 'gone' })
  assert.ok(!runButton(e, a.value, panel, rows[3]).ok)
  assert.equal(e.playback.metrics().inputs, 1)
  assert.ok(runButton(e, b.value, panel, rows[4]).ok)
  assert.equal(e.playback.read('Skiff', 'Hull'), 100)
})

test('an authored panel can bind a structure and a game entity independently across a canvas round trip', async () => {
  const { captureSheet, launchSheet } = await import('../src/panels/sheets')
  const e = setup()
  const panel = hull({
    id: 'wall',
    kind: 'number',
    label: '높이',
    binding: { source: 'feature', field: 'height' },
  })
  assert.ok(e.installPanels([panel]).ok)
  const added = e.addTool(panel.id)
  assert.ok(added.ok)
  const id = added.value
  assert.ok(e.configurePanel(id, { subject: 'Skiff' }).ok)
  assert.ok(e.layout([{ kind: 'target', id, target: { kind: 'feature', id: 'east-guard' } }]).ok)
  const captured = captureSheet(e, e.activeTab.id, 'dual', '두 대상')
  const structure = id + '-feature',
    actor = id + '-subject'
  assert.equal(captured.targets[structure], 'east-guard')
  assert.equal(captured.targets[actor], 'Skiff')
  assert.ok(!JSON.stringify(captured.recipe).includes('east-guard'))
  assert.ok(e.installLibrary([], [captured.recipe]).ok)
  const next = launchSheet(
    e,
    e.activeTab.id,
    captured.recipe,
    { ...captured.targets, [structure]: 'west-guard', [actor]: 'Raft' },
    e.game.world,
  )
  const key = next.ids.get(id)!
  assert.ok(e.openLayout({ kind: 'everlight.editor', version: 2, ...next.desk }).ok)
  assert.equal(e.target(key), 'west-guard')
  assert.equal(entityTarget(e, key, 'subject'), 'Raft')
  assert.ok(e.tab({ kind: 'select', id: e.canvasOf(id) }).ok)
  const tree = e.addTool('game-hierarchy')
  assert.ok(tree.ok)
  const link = { from: { tool: tree.value, port: 'selection' }, to: { tool: id, port: 'subject' } }
  assert.ok(e.wire(link).ok)
  const selected = captureSheet(e, e.activeTab.id, 'linked', '선택 추적')
  assert.equal(selected.targets[actor], undefined)
  assert.ok(e.wire({ from: { tool: 'view', port: 'selection' }, to: { tool: id, port: 'feature' } }).ok)
  assert.equal(e.target(id), 'west-guard')
  assert.ok(e.layout([{ kind: 'target', id, target: { kind: 'feature', id: 'east-guard' } }]).ok)
  assert.deepEqual(
    e.notes.bindings?.filter((w) => w.to.tool === id),
    [link],
  )
  assert.equal(e.target(id), 'east-guard')
  assert.ok(e.unwire(link.to).ok)
  assert.equal(entityTarget(e, id, 'subject'), 'Skiff')
})

const settings = () =>
  definePanel({
    id: 'instrument',
    title: '계기',
    rows: [
      {
        id: 'level',
        label: '단계',
        kind: 'number',
        min: 10,
        max: 20,
        binding: { source: 'property', field: 'strength' },
      },
      { id: 'caption', label: '표시 중', kind: 'value', binding: { source: 'property', field: 'mode' } },
      {
        id: 'mode',
        label: '방식',
        kind: 'select',
        options: ['낮', '밤'],
        binding: { source: 'property', field: 'mode' },
      },
      { id: 'show', label: '표시', kind: 'toggle', binding: { source: 'property', field: 'enabled' } },
    ],
  })
test('settings preserve authored ranges, options, and readout types across editing and nesting', () => {
  const e = setup()
  const original = settings()
  assert.ok(e.installPanels([original]).ok)
  const added = e.addTool(original.id)
  assert.ok(added.ok)
  assert.deepEqual(
    original.properties.find((p) => p.id === 'strength'),
    {
      id: 'strength',
      type: 'number',
      min: 10,
      max: 20,
    },
  )
  assert.ok(!e.configurePanel(added.value, { strength: 21 }).ok)
  assert.ok(!e.configurePanel(added.value, { mode: '새벽' }).ok)
  const fields = rowsOf(original).rows
  const identity = { id: original.id, title: original.title, version: 2 }
  const version = derivePanel(
    original,
    identity,
    { kind: 'replace', row: { ...fields[0].item, max: 30 } },
    { kind: 'replace', row: { ...fields[2].item, options: ['아침', '저녁'] } },
  )
  assert.deepEqual(version.properties.find((p) => p.id === 'mode')?.options, ['아침', '저녁'])
  assert.equal(version.properties.find((p) => p.id === 'strength')?.max, 30)
  assert.equal(original.properties.find((p) => p.id === 'strength')?.max, 20)
  const outer = definePanel({
    id: 'outside',
    title: '외부',
    dependencies: [original],
    rows: [{ id: 'child', label: '내부', kind: 'panel', panel: { id: original.id, version: 1 } }],
  })
  assert.ok(!e.installPanels([{ ...outer, properties: [] }]).ok)
  assert.ok(e.installPanels([outer]).ok)
  assert.throws(
    () =>
      derivePanel(original, identity, {
        kind: 'replace',
        row: { ...fields[2].item, options: ['밤', '밤'] },
      }),
    /선택지/,
  )
})
test('partial numeric and toggle settings stay local until apply, stale settings cannot overwrite', async () => {
  const e = setup()
  const def = settings()
  assert.ok(e.installPanels([def]).ok)
  const created = e.addTool(def.id),
    other = e.addTool(def.id)
  assert.ok(created.ok && other.ok)
  const a = created.value
  const original = e.exportLayout()
  const world = e.game
  for (const input of ['', '1', '21']) {
    e.setSetting(a, 'strength', input)
    assert.equal(e.previewSettings(a)?.ok, false)
    assert.equal(e.commitSettings(a).ok, false)
    assert.equal(e.pendingCount, 1)
    assert.deepEqual(e.exportLayout(), original)
  }
  const pending = await e.saveInputs(async () => assert.fail('local settings never write game files'))
  assert.ok(!pending.ok && pending.error.code === 'settings.pending')
  e.setSetting(a, 'strength', '15')
  e.setSetting(a, 'mode', '밤')
  e.setSetting(a, 'enabled', false)
  assert.ok(e.previewSettings(a)?.ok)
  assert.ok(e.commitSettings(a).ok)
  assert.deepEqual(e.propertiesOf(a), { strength: 15, mode: '밤', enabled: false })
  assert.deepEqual(e.propertiesOf(other.value), {})
  assert.equal(e.pendingCount, 0)
  e.setSetting(a, 'strength', '18')
  assert.ok(e.configurePanel(a, { strength: 16 }).ok)
  const conflict = e.commitSettings(a)
  assert.ok(!conflict.ok && conflict.error.code === 'settings.conflict')
  assert.equal(e.propertiesOf(a).strength, 16)
  e.discard(a)
  assert.equal(e.pendingCount, 0)
  assert.equal(e.game, world)
})

test('removed targets and absent components point to the missing name, never to index -1', async () => {
  const { gameCommand } = await import('../src/panels/game')
  const { fieldInfo } = await import('../src/panels/controls')
  const { attempt } = await import('../../engine/src/result')
  const e = setup()
  for (const [target, field, missing, code] of [
    ['Lost', 'Hull', 'Lost', 'entity.missing'],
    ['Skiff', 'Depth', 'Depth', 'component.missing'],
  ]) {
    const result = attempt(() => fieldInfo(e.game, { source: 'initial', component: field }, target))
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
    assert.equal(result.error.path.at(-1), missing)
  }
  const change = await e.edit([gameCommand(e.game, { kind: 'delete-entity', owner: 'Lost' })])
  assert.ok(!change.ok)
  assert.equal(change.error.code, 'entity.missing')
  assert.equal(change.error.path.at(-1), 'Lost')
  assert.equal(e.game.revision, 0)
})
