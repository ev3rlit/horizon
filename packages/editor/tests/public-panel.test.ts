import test from 'node:test'
import assert from 'node:assert/strict'
import {
  definePanel,
  derivePanel,
  registerProjectTools,
  rowsOf,
  propertyPanel,
  structureInspector,
  exportKit,
  readKit,
  type Control,
  type PanelDefinition,
} from '@everlight/editor/project'
import { Editor } from '../src/model/editor'
import { defineWorkspace } from '../src/model/workspace'
import { defineWorld } from '../../engine/src/world'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import layout from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

const editor = (panels: PanelDefinition[] = []) =>
  new Editor(
    defineWorkspace(layout),
    defineWorld(source),
    async () => {},
    undefined,
    undefined,
    panels.length ? registerProjectTools([], panels) : undefined,
  )

const clouds: Control = {
  id: 'clouds',
  kind: 'value',
  label: '구름량',
  binding: { source: 'parameter', field: 'environment.clouds' },
}
const weather = definePanel({ id: 'weather', title: '날씨', rows: [clouds] })
const setting: Control = {
  id: 'level',
  kind: 'number',
  label: '기준',
  min: 0,
  max: 1,
  binding: { source: 'property', field: 'level' },
}
const threshold = derivePanel(
  weather,
  { id: 'weather', version: 2, title: '날씨 기준' },
  { kind: 'replace', row: { ...clouds, label: '구름 밀도' } },
  { kind: 'add', row: setting },
)

test('public definitions retain ordered changes and infer effects from active rows only', () => {
  assert.deepEqual(
    rowsOf(weather).rows.map((r) => r.item.label),
    ['구름량'],
  )
  assert.deepEqual(
    rowsOf(threshold).rows.map((r) => r.item.label),
    ['구름 밀도', '기준'],
  )
  assert.deepEqual(threshold.derivedFrom, { id: 'weather', version: 1 })
  assert.deepEqual(rowsOf(threshold).steps[1].previous, ['parts', 0])
  assert.deepEqual(threshold.properties, [{ id: 'level', type: 'number', min: 0, max: 1 }])
  assert.ok(threshold.capabilities.includes('edit'))
  const copy = derivePanel(threshold, { id: 'summary', title: '요약' }, { kind: 'remove', id: 'level' })
  assert.deepEqual(copy.properties, [])
  assert.deepEqual(copy.capabilities, ['read'])
  assert.equal(copy.commands.includes('property'), false)
  const builtInCopy = derivePanel(
    propertyPanel,
    { id: 'weather-copy', title: '대기 요약' },
    { kind: 'replace', row: clouds },
  )
  assert.equal(rowsOf(builtInCopy).rows[1].item.kind, 'value')
  assert.equal(rowsOf(propertyPanel).rows[1].item.kind, 'slider')
})

const embedded: Control = {
  id: 'inside',
  kind: 'panel',
  label: '날씨 기준',
  panel: { id: 'weather', version: 2 },
}
const dashboard = definePanel({
  id: 'dashboard',
  title: '점검',
  dependencies: [threshold],
  rows: [
    embedded,
    { id: 'height', kind: 'value', label: '높이', binding: { source: 'feature', field: 'height' } },
  ],
})

test('nested panel versions travel through the public library format and existing canvas objects', () => {
  assert.deepEqual(dashboard.dependencies, [{ id: 'weather', version: 2 }])
  assert.deepEqual(dashboard.properties, threshold.properties)
  assert.deepEqual(dashboard.inputs, [{ id: 'feature', type: 'feature', clock: 'selection' }])
  const original = exportKit({ definitions: [weather, threshold, dashboard] })
  const kit = readKit(JSON.parse(JSON.stringify(original)))
  assert.deepEqual(kit, original)
  const e = editor(kit.panels)
  e.select('scene', 'west-guard')
  assert.ok(e.addTool('dashboard', undefined, 'right').ok)
  assert.equal(e.target('right'), 'west-guard')
  assert.ok(e.configurePanel('right', { level: 0.5 }).ok)
  assert.ok(e.layout([{ kind: 'duplicate', id: 'right', as: 'left' }]).ok)
  assert.ok(e.configurePanel('left', { level: 0.8 }).ok)
  assert.equal(e.configurePanel('left', { level: 5 }).ok, false)
  const restored = editor()
  assert.ok(restored.openLayout(JSON.parse(JSON.stringify(e.exportLayout()))).ok)
  assert.deepEqual(restored.definition('right'), dashboard)
  assert.equal(restored.propertiesOf('right').level, 0.5)
  assert.equal(restored.propertiesOf('left').level, 0.8)
  assert.equal(restored.game.revision, 0)
})

test('inferred entity ports follow nested and re-derived versions without stale command rights', () => {
  const events = definePanel({
    id: 'events',
    title: '명령',
    inputs: ['subject'],
    rows: [
      {
        id: 'send',
        label: '발송',
        kind: 'button',
        binding: { source: 'event', field: 'impact', input: 'subject' },
      },
    ],
  })
  const parent = derivePanel(
    weather,
    { id: 'dispatch', title: '상태', dependencies: [events] },
    { kind: 'add', row: { ...embedded, panel: { id: 'events', version: 1 } } },
  )
  assert.deepEqual(parent.inputs, events.inputs)
  assert.ok(parent.capabilities.includes('run'))
  const report = derivePanel(
    parent,
    { id: 'report', title: '기록', inputs: [] },
    { kind: 'remove', id: 'inside' },
  )
  assert.deepEqual(report.dependencies, [])
  assert.deepEqual(report.inputs, [])
  assert.deepEqual(report.capabilities, ['read'])
  assert.ok(!report.commands.includes('event'))
})

test('the public API rejects incomplete panels, invalid overrides and missing nested versions', () => {
  const panel = { id: 'invalid', title: '오류' }
  assert.throws(() => definePanel({ ...panel, rows: [] }))
  assert.throws(() => definePanel({ ...panel, rows: [{ id: 'value', kind: 'value', label: '미연결' }] }))
  assert.throws(() => definePanel({ ...panel, rows: [clouds, clouds] }))
  assert.throws(() => definePanel({ ...panel, rows: [embedded], dependencies: [weather] }))
  assert.throws(() => derivePanel(weather, panel, { kind: 'remove', id: 'absent' }))
  assert.throws(() =>
    derivePanel(weather, { id: weather.id, title: weather.title, version: weather.version }),
  )
  assert.throws(() =>
    derivePanel(structureInspector, panel, {
      kind: 'add',
      row: { ...clouds, kind: 'number' },
    }),
  )
  assert.throws(() => exportKit({ definitions: [dashboard] }))
  assert.throws(() =>
    readKit({
      ...exportKit({ definitions: [threshold, dashboard] }),
      requires: { panels: [], canvases: [] },
    }),
  )
})

test('nested selection ports cannot be overwritten by local or sibling settings in either order', () => {
  const target = definePanel({
    id: 'target-view',
    title: '대상',
    inputs: ['subject'],
    rows: [
      { id: 'name', kind: 'value', label: '이름', binding: { source: 'identity', input: 'subject' } },
    ],
  })
  const setting: Control = {
    id: 'alias',
    kind: 'text',
    label: '별명',
    binding: { source: 'property', field: 'subject' },
  }
  const settings = definePanel({ id: 'settings', title: '설정', rows: [setting] })
  const include = ({ id, title, version }: PanelDefinition): Control => ({
    id,
    kind: 'panel',
    label: title,
    panel: { id, version },
  })
  const outer = { id: 'outer', title: '보기', dependencies: [target, settings] }
  for (const prop of [setting, include(settings)]) {
    const rows = [include(target), prop]
    for (const order of [rows, [...rows].reverse()]) {
      assert.throws(() => definePanel({ ...outer, rows: order }), /공개 입력과 다른 속성 이름/)
    }
  }
})
