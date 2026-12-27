/** @jsxImportSource everlight-engine/ui */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ui, type Part, type Fields, type Definition } from 'everlight-engine/ui'
import type { Result } from 'everlight-engine/result'
import { editDocument, restore } from 'everlight-engine/ui/authoring'
import { meter, numeric, components } from '@everlight/foundation'
import { durability } from '@everlight/foundation/tools'
import { ticks, intervalEditor } from '../examples/interface-v3/relay'
import { segmented, workspace, catalog, sample } from '../examples/interface-v3/fleet'
import { layoutFrame } from '@everlight/game-ui/portable'

const cases = JSON.parse(
  readFileSync('docs/features/semantic-spatial-interface/v3/contract-cases.json', 'utf8'),
)
const provider = { pkg: 'shop', id: 'buy', version: 1, build: 'engine1', target: 'game' }
const buy = ui.ref('shop', 'buy', 1)
const purchase = ui.define({
  id: 'purchase',
  kind: 'widget',
  version: 1,
  effects: { buy },
  inputs: { amount: { type: 'integer' } },
  body: ui.control('buy', {
    name: '구매',
    role: 'button',
    outputs: { activate: ui.request('buy', { count: ui.input('amount') }) },
  }),
})
const widget = (id: string, body: Part) => ui.define({ kind: 'widget', id, version: 1, body })
const placed = (id: string) =>
  ui.workspace({
    id,
    version: 1,
    body: ui.group('body', []),
    outputs: { inspect: { type: 'record' } },
    placements: [
      ui.place(
        'vehicle',
        ui.use(
          'status',
          ui.ref('everlight', 'durability', 1),
          { title: 'A', amount: ui.constant(sample.a) },
          { inspect: ui.emit('inspect') },
        ),
        id,
        { anchor: { target: 'A' } },
      ),
    ],
  })
const equipment = ui.define({
  id: 'equipment',
  kind: 'widget',
  version: 1,
  inputs: { items: { type: 'list' } },
  outputs: { move: { type: 'record' } },
  body: ui.repeat(
    'bag',
    { items: ui.input('items'), keyBy: ui.item('id'), layout: ui.distribute('block') },
    ui.control('move', {
      role: 'button',
      name: ui.item('id'),
      draggable: true,
      outputs: { move: ui.emit('move', { id: ui.item('id'), to: ui.event('target') }) },
    }),
  ),
})
const examples: Record<string, [Definition, Fields]> = {
  meter: [meter, { title: 'A', amount: sample.a }],
  ticks: [ticks, { ratio: 0.75 }],
  segmented: [segmented, { title: 'A', amount: sample.a }],
  durability: [durability, { title: 'A', amount: sample.a }],
  brightness: [numeric('brightness', 'slider'), { label: '밝기', confirmed: 40 }],
  equipment: [equipment, { items: Array.from({ length: 100 }, (_, i) => ({ id: 'shield-' + i })) }],
  purchase: [purchase, { amount: 2 }],
  dialog: [components.find((x) => x.id === 'dialog')!, { title: '장착', close: '취소' }],
  marker: [placed('marker'), {}],
  surface: [placed('surface'), {}],
  intervalEditor: [intervalEditor, { start: 0, end: 1, record: 'lap', revision: 1 }],
  workspace: [workspace, sample],
}
function ok<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function execute(d: Definition, inputs: Fields) {
  const trace: unknown[] = []
  const plan = ok(ui.compile(d, catalog))
  const session = ok(
    ok(
      plan.prepare(
        {
          inputs,
          id: 'actor',
          emit: (...args) => trace.push(args),
          allowed: () => true,
          request: (e) => trace.push(e),
        },
        { mode: 'live', ...(['marker', 'surface'].includes(d.id) ? { placement: 'vehicle' } : {}) },
      ),
    ).commit(),
  )
  const snapshot = layoutFrame(session.read(), 400, 4000)
  assert.equal(trace.length, 0)
  const target = snapshot.items.find(
    (x) => x.action && (!['intervalEditor'].includes(d.id) || x.key.endsWith('/apply')),
  )
  if (target) {
    if (d.id === 'brightness') {
      ok(session.dispatch(target.key, 'preview', { value: 65 }))
      ok(session.dispatch(target.key, 'commit'))
    } else if (d.id === 'equipment') ok(session.dispatch(target.key, 'move', { target: 'bag' }))
    else ok(session.dispatch(target.key, 'activate'))
    assert.equal(trace.length, 1, d.id)
  }
  session.dispose()
  return {
    snapshot,
    trace,
    origins: plan.origins.map(({ document, path, use }) => ({ document, path, use })),
  }
}
// A JSX template constructs a public use. Inputs and outputs are passed independently of placement.
function instance(d: Definition, js: boolean) {
  const ref = ui.ref('project', d.id, 1)
  const args = Object.fromEntries(Object.keys(examples[d.id][1]).map((k) => [k, ui.input(k)]))
  const outputs = Object.fromEntries(Object.keys(d.outputs ?? {}).map((k) => [k, ui.emit(k)]))
  if (js) return <ui.Use key="instance" refId={ref} inputs={args} outputs={outputs} />
  return ui.use('instance', ref, args, outputs)
}
function assembled(d: Definition, js: boolean) {
  const linked = ok(ui.compile(d, catalog)).root
  const body = js ? (
    <group key="canvas">{instance(d, true)}</group>
  ) : (
    ui.group('canvas', [instance(d, false)])
  )
  return ui.define({
    id: 'view',
    version: 1,
    kind: 'widget',
    body,
    inputs: linked.inputs!,
    outputs: linked.outputs!,
  })
}
for (const [id] of cases.portable) {
  const [doc, inputs] = examples[id]
  for (const format of ['json', 'yaml'] as const)
    for (const route of ['function', 'jsx', 'editor'])
      test('W02 ' + id + ' ' + format + ' ' + route, () => {
        const local = { ...catalog, project: [doc] }
        const target = assembled(doc, false)
        let source = assembled(doc, route === 'jsx')
        if (route === 'editor') {
          const editor = ok(
            editDocument(
              { ...source, body: ui.group('canvas', []) },
              { allowed: () => true, catalog: local },
            ),
          )
          ok(
            editor.apply({
              commandId: 'insert',
              baseRevision: 0,
              scope: 'definition',
              document: 'view',
              path: ['body', 'children'],
              before: [],
              after: [instance(doc, false)],
            }),
          )
          source = editor.read().source
        }
        const round = (d: Definition) => ok(ui.read(ok(ui.write(d, format)), format))
        const restored = round(doc),
          view = round(source)
        assert.deepEqual(view, ok(ui.normalize(target)))
        assert.deepEqual(restored, ok(ui.normalize(doc)))
        const before = ok(ui.compile(target, local)),
          after = ok(ui.compile(view, { ...local, project: [restored] }))
        assert.deepEqual(before.root, after.root)
        assert.ok(after.origins.some((o) => o.span))
        assert.deepEqual(execute(restored, inputs), execute(doc, inputs))
      })
}
test('W02 all twelve rejected paths carry the expected reason and leave the active revision untouched', () => {
  const editor = ok(editDocument(purchase, { allowed: () => true }))
  const first = editor.read()
  const lock = { catalog: { demo: [purchase] }, providers: [provider], releases: { demo: '1' } }
  const bundle = ok(ui.pack([ui.ref('demo', 'purchase', 1)], lock))
  const field = widget('field', ui.text('label', 'field'))
  const rejects: Record<string, () => Result<unknown>> = {
    duplicate: () =>
      ui.compile(
        widget(
          'dup',
          ui.repeat('r', { keyBy: ui.item(), items: ui.constant([1, 1]) }, ui.text('a', 'A')),
        ),
      ),
    loop: () => {
      const a = widget('a', ui.use('self', ui.ref('demo', 'a', 1)))
      return ui.compile(a, { demo: [a] })
    },
    version: () => ui.compile(widget('bad', ui.use('self', ui.ref('demo', 'a', 2)))),
    unit: () =>
      ui.compile(
        {
          ...widget('panel', ui.use('amount', ui.ref('game', 'field', 1), { value: ui.input('mana') })),
          inputs: { mana: { type: 'number', unit: 'mana' } },
        },
        { game: [{ ...field, inputs: { value: { type: 'number', unit: 'health' } } }] },
      ),
    range: () => ui.compile(widget('bad', ui.rect('r', { coverage: 75 }))),
    slot: () =>
      ui.compile(
        { ...segmented, changes: [ui.replace(['body', 'fill'], ui.ref('bad', 'action', 1))] },
        {
          ...catalog,
          bad: [
            {
              ...widget('action', ui.control('c', { name: 'click', role: 'button' })),
              inputs: { ratio: { type: 'ratio' } },
            },
          ],
        },
      ),
    callback: () => ui.write({ ...field, body: { kind: 'text', key: 'bad', text: () => {} } }),
    twoOwners: () =>
      ui.compile({ ...purchase, links: [ui.connect('buy', 'a'), ui.connect('buy', 'b')] }),
    provider: () => ui.pack(bundle.roots, { ...lock, providers: [provider, provider] }),
    build: () => restore(bundle, { ...lock, providers: [{ ...provider, build: 'unauthorized' }] }),
    profile: () => ui.compile({ ...field, requires: ['ime'] }, {}, { capabilities: [] }),
    stale: () =>
      editor.apply({
        commandId: 'late',
        baseRevision: 2,
        scope: 'definition',
        document: 'purchase',
        path: ['body', 'name'],
        before: '구매',
        after: 'buy',
      }),
  }
  for (const [id, , code] of cases.reject) {
    const result = rejects[id]()
    assert.equal(!result.ok && result.error.code, code, id)
    assert.equal(editor.read(), first)
  }
})
