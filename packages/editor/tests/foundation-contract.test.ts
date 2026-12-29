import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  definePanel,
  derivePanel,
  editorPanels,
  exportKit,
  panelSlot,
  panelView,
  readKit,
  registerProjectTools,
  requiredSlots,
  rowsOf,
  type Control,
} from '@everlight/editor/project'
import { Instances } from '../src/panels/definition'

test('each shipped panel can be reconstructed solely from the project exports', () => {
  for (const from of Object.values(editorPanels)) {
    const { id, title, version, size } = from
    const rows = rowsOf(from).rows.map(({ item }) => item)
    const rebuilt = definePanel({ from, id, title, version, size, rows })
    assert.equal(rebuilt, from)
    assert.equal(panelView(rebuilt), panelView(from))
    assert.throws(() => definePanel({ from, id, title: '변경', version, size, rows }))
    if (from.renderer === 'training' || from.renderer === 'material-author') {
      assert.deepEqual(rows, [])
      assert.throws(() => derivePanel(from, { id: 'imitation', title: '사본' }))
      assert.throws(() => definePanel({ from, id, title, version, size, rows: [panelSlot('surface')] }))
    } else {
      assert.throws(() => definePanel({ from, id, title, version, size, rows: [] }))
    }
    assert.equal(Object.isFrozen(from), true)
    for (const key of requiredSlots(from)) {
      assert.throws(
        () => derivePanel(from, { id: 'filtered', title: '필터' }, { kind: 'remove', id: key }),
        /필요한 영역/,
      )
    }
  }
})

test('host renderers and read-only selection references cannot be registered by projects or kits', () => {
  const training = editorPanels['rl-decisions']
  const ordinary = derivePanel(editorPanels.atmosphere, { id: 'forecast', title: '날씨' })
  const kit = exportKit({ definitions: [ordinary] })
  for (const invalid of [
    { ...training, id: 'copied-training' },
    { ...ordinary, id: training.id },
    { ...ordinary, renderer: 'training' },
    { ...ordinary, renderer: 'material-author' },
    { ...editorPanels['material-preview'], id: 'copied-material' },
    { ...ordinary, inputs: training.inputs },
    { ...ordinary, outputs: training.outputs },
    { ...ordinary, adapter: { id: training.id, version: training.version } },
  ]) {
    assert.throws(() => registerProjectTools([], [invalid]))
    assert.throws(() => readKit({ ...kit, panels: [invalid] }))
  }
})

test('public host slots can be reordered, replaced by readouts and derived again', () => {
  const from = editorPanels.profiler
  const clouds: Control = {
    id: 'views',
    label: '구름량',
    kind: 'value',
    binding: { source: 'parameter', field: 'environment.clouds' },
  }
  const panel = definePanel({
    from,
    id: 'profile',
    title: '측정',
    rows: [panelSlot('activity'), panelSlot('views')],
  })
  const edited = derivePanel(
    panel,
    { id: 'profile', title: '측정', version: 2 },
    { kind: 'replace', row: clouds },
  )
  const [first, last] = panelView(edited).rows
  assert.deepEqual(first, panelSlot('activity'))
  assert.deepEqual(last, clouds)
  assert.deepEqual(rowsOf(edited).steps.at(-1)?.previous, ['parts', 1])
  assert.equal(panelView(panel).rows[1].kind, 'slot')
  assert.throws(() =>
    derivePanel(edited, { id: 'outside', title: '권한' }, { kind: 'add', row: panelSlot('approval') }),
  )
  assert.throws(() => definePanel({ id: 'slot', title: '외부', rows: [panelSlot('activity')] }))
  for (const kind of ['number', 'button'] as const)
    assert.throws(() =>
      derivePanel(panel, { id: 'write', title: '쓰기' }, { kind: 'replace', row: { ...clouds, kind } }),
    )
})

test('imported variants cannot change adapters, execution contracts, or inject callbacks', () => {
  const derived = derivePanel(editorPanels.viewport, { id: 'camera', title: '카메라' })
  const original = exportKit({ definitions: [derived] })
  for (const change of [
    { adapter: { id: 'play', version: 1 } },
    { adapter: { id: 'viewport', version: 2 } },
    { adapter: { id: 'constructor', version: 1 } },
    { adapter: undefined },
    { base: 'inspector' },
    { renderer: 'viewport' },
    { capabilities: ['edit'] },
    { commands: ['remove'] },
    { inputs: [{ id: 'name', type: 'text', clock: 'document' }] },
    { outputs: [] },
    { properties: [{ id: 'amount', type: 'number' }] },
    { parts: [] },
    { component: () => {} },
  ]) {
    const invalid = { ...derived, ...change }
    assert.throws(() => readKit({ ...original, panels: [invalid] }))
    assert.throws(() => registerProjectTools([], [invalid as typeof derived]))
  }
  assert.deepEqual(readKit(JSON.parse(JSON.stringify(original))), original)
})

test('a late source read can never write through a replaced canvas object', async () => {
  const instances = new Instances()
  const late = instances.read('a', async () => 'old')
  instances.release('a')
  const current = instances.read('a', async () => 'new')
  assert.equal(await late, undefined)
  assert.equal(await current, 'new')
  assert.equal(instances.size, 0)
  await assert.rejects(
    instances.read('a', async () => {
      throw Error('unreadable')
    }),
    /unreadable/,
  )
  assert.equal(instances.size, 0)
})

test('Foundation routes panel drafts and invocations through the declared field identity', () => {
  const panel = definePanel({
    id: 'action',
    title: '동작',
    rows: [
      { id: 'value', label: '별칭', kind: 'text', binding: { source: 'property', field: 'name' } },
      { id: 'reset', label: '재시작', kind: 'button', binding: { source: 'restart' } },
    ],
  })
  const view = panelView(panel)
  assert.deepEqual({ ...view.dispatch('value', 'edit', 'A').args }, { field: 'value', value: 'A' })
  assert.equal(view.dispatch('reset', 'activate').port, 'activate')
  assert.throws(() => view.dispatch('reset', 'edit', 'A'))
  assert.throws(() => view.dispatch('value', 'activate'))
  assert.throws(() => view.dispatch('missing', 'activate'))
})
