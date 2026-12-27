import test from 'node:test'
import assert from 'node:assert/strict'
import { defineWorld } from '../../engine/src/world'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { declarePanel } from '../src/model/registry'
import { validateWires, transmit, type Wire } from '../src/panels/bindings'
import { derivePanel, propertyPanel, rowsOf, type Control } from '@everlight/editor/project'
import { fieldInfo, readField, validateControl } from '../src/panels/controls'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
const setup = () => new Editor(defineWorkspace(reference), defineWorld(source), async () => {})
const row: Control = {
  id: 'distance',
  kind: 'number',
  label: '높이',
  unit: 'm',
  binding: { source: 'feature', field: 'height' },
}
test('readout sources retain original and replacement locations through composition', () => {
  const base = JSON.stringify(propertyPanel)
  const next = derivePanel(
    propertyPanel,
    { id: 'terrain-copy', title: '구조물과 환경' },
    { kind: 'add', row },
    { kind: 'remove', id: 'haze' },
    { kind: 'replace', row: { ...row, label: '첨탑 높이' } },
  )
  const plan = rowsOf(next)
  assert.equal(plan.rows.at(-1)?.item.label, '첨탑 높이')
  assert.deepEqual(plan.steps.at(-1)?.previous, ['parts', propertyPanel.parts.length])
  assert.equal(
    plan.rows.some((r) => r.item.id === 'haze'),
    false,
  )
  assert.equal(JSON.stringify(propertyPanel), base)
  assert.throws(() => derivePanel(next, { id: 'again', title: '수정본' }, { kind: 'add', row }))
  const e = setup()
  const meta = fieldInfo(e.game, { source: 'feature', field: 'height' }, 'west-guard')
  assert.equal(meta.unit, 'm')
  assert.ok(meta.write && meta.read && meta.min !== undefined)
  assert.equal(meta.value, 470)
  assert.deepEqual(meta.path.slice(-1), ['height'])
  for (const source of ['computed', 'runtime'] as const)
    assert.throws(() => validateControl({ ...row, binding: { source, field: 'power' } }), /읽기/)
  assert.throws(() => fieldInfo(e.game, row.binding!, 'missing'), /대상/)
})
test('direction, duplicates, cycles, units, clock and explicit conversions', () => {
  const endpoint = { id: 'length', type: 'number', unit: 'm', clock: 'document' } as const
  const def = (id: string, input: Record<string, string> = {}) =>
    declarePanel({
      id,
      version: 1,
      title: id,
      renderer: 'controls',
      inputs: [{ ...endpoint, ...input }],
      outputs: [endpoint],
    })
  const graph = [
    def('one'),
    def('two'),
    def('three', { unit: 'cm' }),
    def('four', { clock: 'simulation' }),
    def('five', { type: 'entity' }),
  ]
  const wire = (from: string, to: string): Wire => ({
    from: { tool: from, port: 'length' },
    to: { tool: to, port: 'length' },
  })
  const a = wire('one', 'two')
  const b = wire('two', 'three')
  const check = (...links: Wire[]) => validateWires(links, (id) => graph.find((d) => d.id === id))
  check(a)
  assert.throws(() => check(a, a), /중복/)
  assert.throws(() => check(a, wire('two', 'one')), /순환/)
  assert.throws(() => check(b), /단위/)
  assert.throws(() => check(wire('one', 'four')), /시간/)
  assert.throws(() => check(wire('one', 'five')), /타입/)
  assert.throws(() => check(wire('missing', 'two')))
  assert.throws(() => check({ ...a, from: { tool: 'one', port: 'absent' } }))
  check({ ...b, convert: 'cm' })
  assert.equal(transmit(2, endpoint, 'cm'), 200)
  assert.throws(() => check({ ...b, convert: 's' }))
})
test('connect, disconnect and target deletion never switch to an unrelated entity', () => {
  const e = setup()
  const candidate: Wire = {
    from: { tool: 'view', port: 'selection' },
    to: { tool: 'pinned', port: 'target' },
  }
  assert.ok(e.wire(candidate).ok)
  assert.equal(e.target('pinned'), 'west-guard')
  assert.equal(e.notes.links.length, 0)
  assert.ok(!e.wire(candidate).ok)
  assert.ok(e.unwire(candidate.to).ok)
  assert.equal(e.target('pinned'), 'east-guard')
  assert.ok(e.wire(candidate).ok)
  assert.ok(e.layout([{ kind: 'close', id: 'pinned' }]).ok)
  assert.equal(e.notes.bindings?.length ?? 0, 0)
  assert.equal(e.game.revision, 0)
})
test('validated previews are separate from applying and canceling a stale field', async () => {
  const e = setup()
  const add = e.addTool(propertyPanel.id)
  assert.ok(add.ok)
  const id = add.value
  e.setParameter(id, 'environment.haze', '0.6')
  const before = e.game
  const preview = e.previewParameters(id)
  assert.ok(preview.ok)
  assert.equal(preview.value.world.environment.haze, 0.6)
  assert.equal(e.game, before)
  e.input('pinned', 'height', '550')
  await e.commit('pinned')
  const result = e.previewParameters(id)
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'revision.conflict')
  assert.equal(e.pendingCount, 1)
  e.discard(id)
  assert.equal(e.pendingCount, 0)
  assert.equal(e.game.world.environment.haze, before.world.environment.haze)
})

test('group and property contracts reject dangling parents and read-only writes before registration', () => {
  const e = setup()
  const props = declarePanel({
    id: 'settings',
    renderer: 'controls',
    version: 1,
    title: '설정',
    properties: [
      { id: 'quality', type: 'text', options: ['fast', 'full'] },
      { id: 'visible', type: 'boolean' },
    ],
    parts: [
      { kind: 'add', row: { id: 'group', kind: 'row', label: '출력' } },
      {
        kind: 'add',
        row: {
          id: 'quality',
          parent: 'group',
          kind: 'select',
          label: '품질',
          options: ['fast', 'full'],
          binding: { source: 'property', field: 'quality' },
        },
      },
      {
        kind: 'add',
        row: {
          id: 'visible',
          parent: 'group',
          kind: 'toggle',
          label: '표시',
          binding: { source: 'property', field: 'visible' },
        },
      },
    ],
  })
  assert.ok(e.installPanels([props]).ok)
  const created = e.addTool('settings')
  assert.ok(created.ok)
  assert.ok(e.configurePanel(created.value, { quality: 'fast', visible: true }).ok)
  assert.equal(e.configurePanel(created.value, { quality: 'huge' }).ok, false)
  const before = e.exportLayout()
  for (const bad of [
    { ...row, parent: 'missing' },
    { ...row, unit: 'cm' },
    { ...row, binding: { source: 'runtime', component: 'v' } },
    { id: 'loop', parent: 'loop', kind: 'row', label: '순환' },
  ]) {
    assert.equal(
      e.installPanels([{ ...props, id: 'broken', parts: [{ kind: 'add', row: bad }] }]).ok,
      false,
    )
    assert.deepEqual(e.exportLayout(), before)
  }
})

test('reuse only compiled immutable inspection plans, never readings or mutable drafts', () => {
  const first = rowsOf(propertyPanel)
  assert.equal(first, rowsOf(propertyPanel))
  assert.ok(Object.isFrozen(first.rows))
  const haze = first.rows.find((r) => r.item.id === 'haze')!.item
  const info = fieldInfo(setup().game, haze.binding!)
  assert.equal(readField(haze, { ...info, value: 0.6 }), '0.6')
  assert.equal(readField(haze, { ...info, value: 0.4 }), '0.4')
  const editable = structuredClone(propertyPanel)
  const original = rowsOf(editable)
  const part = editable.parts[0]
  assert.ok(part.kind === 'add')
  part.row.label = '노을'
  assert.notEqual(original, rowsOf(editable))
  assert.equal(rowsOf(editable).rows[0].item.label, '노을')
  assert.notEqual(first.rows[0].item.label, '노을')
})
