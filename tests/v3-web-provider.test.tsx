import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ui } from 'everlight-engine/ui'
import { EngineFault, type Result } from 'everlight-engine/result'
import { ProviderView, reactProviders, type ReactProviderProps } from '@everlight/game-ui/react-dom'
import { layoutFrame } from '@everlight/game-ui/portable'

const ref = ui.ref('fleet', 'vehicleWeb', 1)
const lock = { ...ref, build: 'fleet-web-2026', target: 'react-dom' }
function value<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
const status = ui.define({
  kind: 'widget',
  version: 1,
  id: 'panel',
  inputs: { title: { type: 'string' } },
  outputs: { inspect: { type: 'record' } },
  body: ui.group('outer', [
    {
      kind: 'provider',
      key: 'status',
      ref,
      inputs: { title: ui.input('title') },
      outputs: { inspect: ui.emit('inspect') },
    },
  ]),
})
test('provider identity includes version, build and target and excludes tool implementations', () => {
  const Component = () => null
  const registration = { ...lock, Component }
  for (const change of [
    { target: 'tool' },
    { build: 'other' },
    { id: 'other' },
    { version: 2 },
    { pkg: 'other' },
  ])
    assert.throws(() => reactProviders([lock], [{ ...registration, ...change }]), /ui.provider/)
  assert.throws(() => reactProviders([lock, lock], []), /ui.provider/)
  assert.throws(() => reactProviders([lock], [registration, registration]), /ui.provider/)
  assert.throws(
    () => reactProviders([{ ...lock, target: 'tool' }], [{ ...registration, target: 'tool' }]),
    /ui.provider/,
  )
  assert.equal(reactProviders([lock], []).resolve(ref), undefined)
  assert.equal(reactProviders([lock], [registration]).resolve(ref), Component)
})

test('nested provider receives only its public fields, never dispatches during server rendering', () => {
  let events = 0
  const plan = value(ui.compile(status, {}, { providers: [lock] }))
  const session = value(
    value(
      plan.prepare({
        inputs: { title: 'A', privateInput: 42 },
        emit() {
          events++
        },
      }),
    ).commit(),
  )
  const nodeKey = session.read()!.children[0]!.key
  const Component = ({ inputs, outputs }: ReactProviderProps) => {
    assert.deepEqual(Object.keys(inputs), ['title'])
    assert.ok(Object.isFrozen(inputs))
    const dispatch = outputs.inspect
    if (dispatch) assert.equal(dispatch(), false)
    return <button disabled={!dispatch}>{String(inputs.title)}</button>
  }
  const registry = reactProviders([lock], [{ ...lock, Component }])
  assert.match(
    renderToStaticMarkup(<ProviderView session={session} registry={registry} nodeKey={nodeKey} />),
    /disabled/,
  )
  assert.equal(
    renderToStaticMarkup(
      <ProviderView session={session} registry={registry} nodeKey={nodeKey} allow={() => true} />,
    ),
    '<button>A</button>',
  )
  assert.equal(events, 0)
  assert.equal(session.inspect().subscriptions, 0)
  assert.throws(() => layoutFrame(session.read(), 300, 80), /unsupported/)
  session.dispose()
})

test('a non-web target requires an explicit compatible fallback', () => {
  const unsupported = ui.compile(status, {}, { providers: [] })
  assert.ok(!unsupported.ok && unsupported.error.code === 'ui.unsupported')
  const doc = ui.define({
    kind: 'widget',
    version: 1,
    id: 'caption',
    inputs: { title: { type: 'string' } },
    body: {
      kind: 'provider',
      key: 'status',
      ref,
      requires: ['reactDom'],
      inputs: { title: ui.input('title') },
      fallback: ui.text('caption', ui.input('title')),
    },
  })
  const plan = value(ui.compile(doc, {}, { providers: [] }))
  assert.ok(plan.support.some((s) => s.mode === 'fallback'))
  const live = value(value(plan.prepare({ inputs: { title: 'A' } })).commit())
  assert.equal(layoutFrame(live.read(), 300, 80).items[0].text, 'A')
  live.dispose()
})
