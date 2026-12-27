/** @jsxImportSource everlight-engine/ui */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ui, type Part, type Fields, type Definition, type Catalog } from 'everlight-engine/ui'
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
function link(d: Definition, registry: Catalog = catalog) {
  return ok(ui.compile(d, registry))
}
function execute(plan: ReturnType<typeof link>, id: string, inputs: Fields, placement?: string) {
  const trace: unknown[] = []
  const session = ok(
    ok(
      plan.prepare(
        {
          inputs,
          id: 'actor',
          emit: (port, args) => trace.push([port, args]),
          allowed: (ref, args) =>
            ref.pkg === 'shop' && ref.id === 'buy' && ref.version === 1 && args.count === 2,
          request: (e) => trace.push(e),
        },
        { mode: 'live', ...(placement ? { placement } : {}) },
      ),
    ).commit(),
  )
  const frame = () => layoutFrame(session.read(), 400, 4000)
  try {
    const original = session.read()
    const snapshot = frame()
    assert.ok(snapshot.items.length > 0, id)
    assert.deepEqual(trace, [])
    const actions = snapshot.items.filter((x) => x.action)
    const target = actions.find((x) =>
      id === 'equipment'
        ? x.name === 'shield-7'
        : id === 'intervalEditor'
          ? x.key.endsWith('/apply')
          : true,
    )
    if (['meter', 'ticks', 'segmented'].includes(id)) {
      assert.equal(actions.length, 0)
    } else {
      assert.ok(target, id + ' should be interactive')
      if (plan.root.id === 'view') assert.match(target.key, /^view\/(?:canvas\/)?instance\//)
      if (id === 'brightness') {
        const displayed = () => frame().items.find((i) => i.key === target.key)?.value
        ok(session.dispatch(target.key, 'preview', { value: 65 }))
        assert.equal(displayed(), 65)
        ok(session.dispatch(target.key, 'cancel'))
        assert.equal(displayed(), 40)
        assert.deepEqual(trace, [])
        ok(session.dispatch(target.key, 'preview', { value: 65 }))
        ok(session.dispatch(target.key, 'commit'))
        assert.deepEqual(trace, [['change', { value: 65 }]])
      } else if (id === 'equipment') {
        const items = inputs.items as Fields[]
        ok(session.update({ ...inputs, items: items.toReversed() }))
        assert.equal(frame().items.find((i) => i.key === target.key)?.name, 'shield-7')
        ok(session.dispatch(target.key, 'move', { target: 'bag' }))
        assert.deepEqual(trace, [['move', { id: 'shield-7', to: 'bag' }]])
      } else {
        if (id === 'intervalEditor') {
          const field = (suffix: string) => actions.find((a) => a.key.endsWith('/' + suffix))!.key
          ok(session.dispatch(field('endslider'), 'preview', { value: 5 }))
          ok(session.dispatch(field('startspinbutton'), 'commit', { value: 2 }))
          assert.deepEqual(trace, [])
        }
        ok(session.dispatch(target.key, 'activate'))
        if (id === 'intervalEditor')
          assert.deepEqual(trace, [['select', { record: 'lap', revision: 1, start: 2, end: 5 }]])
        else if (id === 'purchase') {
          const requestId = (trace[0] as { id: string }).id
          assert.match(requestId, /^actor\/[1-9][0-9]*$/)
          assert.deepEqual(trace, [{ ref: buy, args: { count: 2 }, id: requestId, origin: target.key }])
        } else if (id === 'workspace') {
          const vehicle = placement ? (placement === 'right' ? 'B' : 'A') : 'a'
          assert.deepEqual(trace, [['inspect', { id: vehicle }]])
        } else assert.deepEqual(trace, [[id === 'dialog' ? 'dismiss' : 'inspect', {}]])
      }
      assert.equal(trace.length, 1, id)
    }
    return {
      original,
      snapshot,
      trace,
      after: session.read(),
      origins: plan.origins.map(({ document, path, use, ref }) => ({ document, path, use, ref })),
    }
  } finally {
    session.dispose()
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
    kind: d.placements ? 'workspace' : 'widget',
    body,
    // A placement is resolved by key at each boundary. The wrapper must expose the
    // same placement to reach the child instance instead of its empty primary body.
    ...(d.placements
      ? { placements: d.placements.map((place) => ({ ...place, use: instance(d, js) })) }
      : {}),
    inputs: linked.inputs!,
    outputs: linked.outputs!,
  })
}
assert.equal(cases.portable.length, 12)
assert.deepEqual(cases.portable.map(([id]: string[]) => id).sort(), Object.keys(examples).sort())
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
              {
                ...source,
                body: ui.group('canvas', []),
                ...(source.placements ? { placements: [] } : {}),
              },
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
          if (source.placements)
            ok(
              editor.apply({
                commandId: 'place',
                baseRevision: 1,
                scope: 'placement',
                document: 'view',
                path: ['placements'],
                before: [],
                after: source.placements,
              }),
            )
          source = editor.read().source
        }
        const round = (d: Definition) => ok(ui.read(ok(ui.write(d, format)), format))
        const restored = round(doc),
          view = round(source)
        assert.deepEqual(view, ok(ui.normalize(target)))
        assert.deepEqual(restored, ok(ui.normalize(doc)))
        const before = link(source, local)
        const after = link(view, { ...local, project: [restored] })
        assert.deepEqual(before.root, after.root)
        for (const document of [doc.id, 'view']) {
          const origin = after.origins.find(
            (o) =>
              o.document.id === document && o.span && (document !== 'view' || o.ref?.pkg === 'project'),
          )
          assert.ok(origin?.span, document + ' must retain its own source span')
          const [start, end] = origin.span
          const bytes = Buffer.from(ok(ui.write(document === 'view' ? view : restored, format)))
          assert.ok(start >= 0 && end > start && end <= bytes.length)
          if (document === 'view') assert.match(bytes.subarray(start, end).toString('utf8'), /instance/)
        }
        const original = link(doc),
          reopened = link(restored)
        const placements = doc.placements?.map((p) => p.key) ?? []
        if (id !== 'marker' && id !== 'surface') placements.unshift('')
        for (const placement of placements) {
          const run = (plan: typeof before) => execute(plan, id, inputs, placement)
          const active = run(before),
            restoredView = run(after)
          assert.deepEqual(restoredView, active)
          assert.deepEqual(run(reopened), run(original))
        }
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
  const firstPath: Record<string, (string | number)[]> = {
    duplicate: ['body', 'items', 1],
    loop: ['body'],
    version: ['body', 'ref'],
    unit: ['body', 'inputs', 'value'],
    range: ['body', 'coverage'],
    slot: ['body', 'children', 1],
    callback: ['body', 'text'],
    twoOwners: ['links', 1],
    provider: ['shop/buy@1'],
    build: ['providers', 0, 'build'],
    profile: ['requires'],
    stale: ['baseRevision'],
  }
  assert.equal(cases.reject.length, 12)
  for (const [id, , code] of cases.reject) {
    const result = rejects[id]()
    assert.ok(!result.ok, id)
    assert.deepEqual([result.error.code, result.error.path], [code, firstPath[id]], id)
    assert.equal(editor.read(), first)
  }
})
