import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ui, type Definition, type Fields } from 'everlight-engine/ui'
import { editDocument, restore } from 'everlight-engine/ui/authoring'
import type { Result } from 'everlight-engine/result'
import { layoutFrame } from '@everlight/game-ui/portable'
import { examples } from '@everlight/foundation/examples'
import { inspectionForm, panelForm, panelTools, tools } from '@everlight/foundation/tools'
import {
  catalog,
  sample,
  workspace,
  segmented,
  releases,
  segmentedStatus,
} from '../examples/interface-v3/fleet'
import { relay, replay } from '../examples/interface-v3/relay'
function ok<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function render(doc: Definition, inputs: Fields) {
  const session = ok(ok(ok(ui.compile(doc, catalog)).prepare({ inputs })).commit())
  const frame = layoutFrame(session.read(), 320, 120)
  session.dispose()
  return frame
}
test('P0 all public catalogue examples prepare without the editor', () => {
  for (const ex of examples) {
    const doc = tools.everlight.find((x) => x.id === ex.id)!
    const snapshot = render(doc, ex.inputs)
    assert.ok(snapshot.items.length, doc.id)
    if (doc.id === 'image') {
      const src = snapshot.items.find((item) => item.kind === 'image')?.src
      assert.ok(src && src.startsWith('data:image/svg+xml,'))
      assert.match(decodeURIComponent(src), /<svg .*<path .*<\/svg>$/)
    }
  }
})
test('W01 one definition, four placements, isolated width and selection, reopen and recompose', () => {
  const changes: string[] = []
  const w = ok(editDocument(workspace, { catalog, allowed: () => true }))
  const plan = ok(ui.compile(workspace, catalog))
  const views = ['left', 'right', 'hud', 'world'].map((placement) =>
    ok(
      ok(
        plan.prepare(
          { inputs: sample, emit: (_, args) => changes.push(String(args.id)) },
          { placement },
        ),
      ).commit(),
    ),
  )
  const meters = () =>
    views.map((s) => {
      const field = layoutFrame(s.read(), 120, 120).items.find((i) => i.role === 'meter')!
      return Number(field.value) / field.max!
    })
  assert.deepEqual(meters(), [0.75, 0.5, 0.75, 0.75])
  const next = { ...sample, a: { ...sample.a, current: 40 } }
  views.forEach((s, i) => {
    if (i !== 1) ok(s.update(next))
  })
  assert.deepEqual(meters(), [0.4, 0.5, 0.4, 0.4])
  const edit = {
    document: 'workspace',
    commandId: 'resize',
    baseRevision: 0,
    scope: 'placement' as const,
    path: ['placements', 'world', 'overrides', 'width'],
    before: 120,
    after: 96,
  }
  ok(w.apply(edit))
  assert.equal(w.read().source.placements![3].overrides!.width, 96)
  ok(w.undo('back'))
  ok(w.redo('again'))
  const world = views[3]
  const marker = layoutFrame(world.read(), 96, 120)
  const btn = marker.items.find((i) => i.action)!
  assert.equal(btn.width, 96)
  const ticket = world.begin(btn.key)!
  assert.ok(world.release(ticket))
  assert.equal(world.release(ticket), false)
  assert.deepEqual(changes, ['A'])
  for (const v of views) {
    assert.equal(v.inspect().requests, 0)
    v.dispose()
  }
  const lock = { catalog: { ...catalog, fleet: [w.read().source] }, releases }
  const portable = ok(ui.pack([ui.ref('fleet', 'workspace', 1)], lock))
  const installed = ok(restore(JSON.parse(JSON.stringify(portable)), lock))
  assert.equal(installed.catalog.everlight.filter((d) => d.id === 'durability').length, 1)
  assert.ok(ok(ui.compile(installed.catalog.fleet[0], installed.catalog)).origins.length)
})
test('W03 W04 derived fill keeps one accessible meter and 7.5 active cells', () => {
  for (const [current, max] of [
    [75, 100],
    [0.75, 1],
    [0, 100],
    [100, 100],
  ]) {
    const { items } = render(segmented, { title: '내구도', amount: { current, max } })
    assert.equal(items.filter((i) => i.role === 'meter').length, 1)
    const cells = items.filter((i) => i.key.endsWith('/mark'))
    assert.equal(cells.length, 10)
    assert.ok(Math.abs(cells.reduce((s, c) => s + c.width, 0) / (320 - 18) - current / max) < 1e-8)
  }
  const lock = { catalog, releases }
  const mixed = ok(ui.pack([ui.ref('fleet', segmentedStatus.id, 1)], lock))
  assert.deepEqual(Object.keys(mixed.catalog).sort(), ['everlight', 'fleet', 'relay'])
  assert.equal(ui.compile(segmentedStatus, relay).ok, false)
  assert.equal(
    render(segmentedStatus, { title: 'A', amount: sample.a }).items.filter((i) => i.action).length,
    1,
  )
})
test('W13 Relay creates its own interval tool, changes drafts and uses a controlled output', () => {
  const lock = { catalog: relay, releases }
  const bundle = ok(ui.pack([ui.ref('relay', 'replay', 1)], lock))
  assert.deepEqual(Object.keys(bundle.catalog), ['relay'])
  const trace: Fields[] = []
  const plan = ok(ui.compile(replay, relay))
  const session = ok(
    ok(
      plan.prepare({
        inputs: { record: 'lap', revision: 2, start: 0, end: 1 },
        emit: (_, event) => trace.push(event),
      }),
    ).commit(),
  )
  const items = () => layoutFrame(session.read(), 320, 250).items
  const [left, right, apply, cancel] = items()
  ok(session.dispatch(right.key, 'preview', { value: 4 }))
  ok(session.dispatch(left.key, 'preview', { value: 2 }))
  assert.equal(items()[1].min, 3)
  assert.equal(session.dispatch(left.key, 'preview', { value: 4 }).ok, false)
  ok(session.dispatch(apply.key, 'activate'))
  ok(session.dispatch(cancel.key, 'activate'))
  assert.deepEqual(trace, [{ record: 'lap', revision: 2, start: 2, end: 4 }])
  assert.equal(items()[0].value, 0)
  assert.equal(session.inspect().requests, 0)
  session.dispose()
})

test('Foundation inspector composes typed fields, readouts and host actions without the editor', () => {
  const columns = [
    { id: 'count', label: '개수', unit: '개', editor: { min: 1, max: 10, whole: true } },
    { id: 'size', label: '크기', unit: 'm' },
  ]
  const original = inspectionForm('measure', columns)
  const extended = inspectionForm('compare', [...columns, { id: 'width', label: '폭' }])
  const inputs = { title: 'A', category: '표본', values: { count: 2, size: '3', width: '4' } }
  const plan = ok(ui.compile(extended, tools))
  assert.equal(
    plan.prepare({ inputs: { ...inputs, values: { count: 1.5, size: '3', width: '4' } } }).ok,
    false,
  )
  const emitted: unknown[] = []
  const session = ok(
    ok(plan.prepare({ inputs, emit: (port, args) => emitted.push([port, args]) })).commit(),
  )
  const [heading, rows] = session.read()!.children
  assert.equal(original.body!.children![1].children!.length, 2)
  assert.deepEqual(
    rows.children.map((n) => n.props.name),
    ['개수', '크기', '폭'],
  )
  const [number, readout] = rows.children
  assert.equal(readout.props.text, '3')
  assert.equal(session.dispatch(number.key, 'commit', { value: 11 }).ok, false)
  assert.equal(session.dispatch(number.key, 'commit', { value: 1.5 }).ok, false)
  assert.equal(session.dispatch(readout.key, 'commit', { value: 7 }).ok, false)
  assert.equal(emitted.length, 0)
  ok(session.dispatch(number.key, 'commit', { value: 7 }))
  ok(session.dispatch(heading.children[3].children[0].key, 'activate'))
  assert.deepEqual(emitted, [
    ['change', { field: 'count', value: 7 }],
    ['focus', {}],
  ])
  session.dispose()
})

test('Foundation panels expose ordered outlets and route uncommitted input without a DOM host', () => {
  const fields = [
    { id: 'surface', kind: 'slot', label: '장면' },
    { id: 'fields', kind: 'column', label: '속성' },
    { id: 'amount', parent: 'fields', kind: 'number', label: '수량', min: 0, max: 4 },
    { id: 'send', kind: 'button', label: '확정' },
  ] as const
  const form = panelForm('delivery', 2, fields)
  const plan = ok(ui.compile(JSON.parse(JSON.stringify(form)), panelTools))
  const session = ok(ok(plan.prepare({ inputs: {} })).commit())
  const [surface, group, send] = session.read()!.children
  assert.equal(surface.kind, 'slot')
  assert.equal(surface.children[0].children[0].props.name, '장면')
  const amount = group.children[0]
  assert.equal(amount.props.role, 'spinbutton')
  assert.equal(amount.props.max, 4)
  const draft = ok(session.dispatch(amount.key, 'edit', { raw: '-' })).events[0]
  assert.equal(draft.port, 'change')
  assert.deepEqual({ ...draft.args }, { field: 'amount', value: '-' })
  const press = ok(session.dispatch(send.key, 'activate')).events
  assert.equal(press.length, 1)
  assert.equal(press[0].args.field, 'send')
  assert.equal(session.dispatch(surface.key, 'activate').ok, false)
  session.dispose()
  assert.throws(() => panelForm('invalid', 1, [...fields, fields[0]]))
  assert.throws(() => panelForm('invalid', 1, [fields[2]]))
  assert.throws(() => panelForm('invalid', 1, [{ ...fields[1], parent: 'fields' }]))
})
