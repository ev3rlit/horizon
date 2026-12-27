import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ui, type Definition, type UIHost } from 'everlight-engine/ui'
import { editDocument, restore, resolveTokens } from 'everlight-engine/ui/authoring'
import type { Result } from 'everlight-engine/result'

function ok<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function code(r: Result<unknown>, s: string) {
  assert.equal(!r.ok && r.error.code, 'ui.' + s)
}
const command = ui.ref('market', 'buy', 1)
const purchase = ui.define({
  kind: 'widget',
  id: 'purchase',
  version: 1,
  inputs: { count: { type: 'integer', range: [1, 8] } },
  effects: { buy: command },
  body: ui.control('buy', {
    role: 'button',
    name: '구매',
    outputs: { activate: ui.request('buy', { count: ui.input('count') }) },
  }),
})
const open = (doc: Definition, host: UIHost, mode: 'sample' | 'live' = 'live') =>
  ok(ok(ok(ui.compile(doc)).prepare(host, { mode })).commit())

test('W07 W12 real generations survive recolour but never an ABA, revocation or restored execution', () => {
  const requests: unknown[] = []
  const host = {
    id: 'instance1',
    inputs: { count: 1 },
    allowed: () => true,
    request: (x: unknown) => requests.push(x),
  }
  const a = open(purchase, host),
    b = open(purchase, { ...host, id: 'instance2' })
  const key = a.read()!.key
  const first = a.begin(key)!
  ok(a.update({ count: 2 }))
  ok(a.update({ count: 1 }))
  assert.equal(a.release(first), false)
  const second = a.begin(key)!
  ok(a.update({ count: 1 }, { theme: 'day' }))
  assert.equal(a.release(second), true)
  assert.equal(a.release(second), false)
  const held = a.begin(key)!
  let revoked = 0
  a.subscribe(() => {
    throw Error()
  })
  a.subscribe(() => revoked++)
  a.revoke()
  assert.equal(a.read(), null)
  assert.equal(a.release(held), false)
  assert.equal(revoked, 1)
  assert.equal(a.inspect().subscriptions, 0)
  assert.equal(b.read()?.key, key)
  assert.equal(requests.length, 1)
  assert.equal(b.inspect().requests, 0)
  a.dispose()
  b.dispose()
})
test('W12 failed preparation, preview, repeated commit and discard have no external effects', () => {
  const plan = ok(ui.compile(purchase))
  const host = { id: 'p', inputs: { count: 1 }, request: () => assert.fail(), allowed: () => true }
  code(plan.prepare({ ...host, inputs: { count: 0 } }), 'range')
  code(plan.prepare(host, { mode: 'prediction' }), 'unsupported')
  const prepared = ok(plan.prepare(host))
  const s = ok(prepared.commit())
  code(prepared.commit(), 'closed')
  code(s.dispatch(s.read()!.key, 'activate'), 'denied')
  s.dispose()
  const discarded = ok(plan.prepare(host))
  discarded.discard()
  code(discarded.commit(), 'closed')
})
test('W05 isolated draft, commit and cancel through one portable interaction', () => {
  const messages: unknown[] = []
  const doc = ui.define({
    kind: 'widget',
    id: 'brightness',
    version: 1,
    inputs: { confirmed: { type: 'number' } },
    outputs: { change: { type: 'record' } },
    state: { draft: ui.input('confirmed') },
    rules: [
      { id: 'set', on: 'preview', set: { draft: ui.event('value') } },
      { id: 'confirm', on: 'commit', emit: { port: 'change', args: { value: ui.state('draft') } } },
      { id: 'cancel', on: 'cancel', set: { draft: ui.input('confirmed') } },
    ],
    body: ui.control('handle', {
      role: 'slider',
      name: '밝기',
      value: ui.state('draft'),
      min: 0,
      max: 100,
    }),
  })
  const s = open(doc, { inputs: { confirmed: 40 }, emit: (port, args) => messages.push([port, args]) })
  const key = s.read()!.key
  ok(s.dispatch(key, 'preview', { value: 65 }))
  ok(s.dispatch(key, 'commit'))
  ok(s.dispatch(key, 'cancel'))
  code(s.dispatch(key, 'preview', { value: 101 }), 'range')
  assert.deepEqual(messages, [['change', { value: 65 }]])
  assert.equal(s.read()?.props.value, 40)
  s.dispose()
})
test('W04 W13 one writer, all-view prepare, retries, undo, redo and display failure', () => {
  const doc = ok(editDocument(purchase, { allowed: () => true }))
  const cmd = {
    document: 'purchase',
    commandId: 'p1',
    baseRevision: 0,
    scope: 'definition' as const,
    path: ['body', 'name'],
    before: '구매',
    after: 'Buy',
  }
  let commits = 0,
    discards = 0
  doc.follow('a', () => ({
    commit() {
      commits++
    },
    discard() {
      discards++
    },
  }))
  const stop = doc.follow('b', () => {
    throw Error('device')
  })
  assert.equal(doc.apply(cmd).ok, false)
  assert.equal(discards, 1)
  assert.equal(doc.read().revision, 0)
  stop()
  doc.follow('c', () => ({
    commit() {
      throw Error('late')
    },
    discard() {},
  }))
  assert.deepEqual(ok(doc.apply(cmd)).failedViews, ['c'])
  assert.equal(ok(doc.apply(cmd)).revision, 1)
  assert.equal(commits, 1)
  code(doc.apply({ ...cmd, commandId: 'p2' }), 'conflict')
  code(doc.apply({ ...cmd, after: 'changed' }), 'conflict')
  ok(doc.undo('undo'))
  assert.equal(doc.read().source.body?.name, '구매')
  ok(doc.redo('redo'))
  assert.equal(doc.read().source.body?.name, 'Buy')
  const readOnly = ok(editDocument(purchase, { allowed: () => false }))
  ok(readOnly.preview(cmd))
  code(readOnly.apply(cmd), 'denied')
})
test('W13 packaging follows reachable roots and rejects build or content substitution', () => {
  const lock = {
    catalog: { demo: [purchase] },
    releases: { demo: '1' },
    providers: [{ ...command, target: 'game', build: 'v1' }],
  }
  const bundle = ok(ui.pack([ui.ref('demo', 'purchase', 1)], lock))
  ok(restore(JSON.parse(JSON.stringify(bundle)), lock))
  code(restore(bundle, { ...lock, providers: [{ ...lock.providers[0], build: 'v2' }] }), 'lock')
  code(ui.pack(bundle.roots, { ...lock, providers: [...lock.providers, ...lock.providers] }), 'provider')
  code(ui.pack(bundle.roots, { ...lock, catalog: {} }), 'reference')
  code(resolveTokens({ a: { alias: 'b' }, b: { alias: 'a' } }), 'cycle')
  assert.equal(ok(resolveTokens({ fg: { alias: 'ink' }, ink: '#111' }, { ink: '#222' })).fg, '#222')
})

test('P3-1 P3-2 reviewer checks proposal, public diff and approval independently in both arrival orders', () => {
  for (const winner of ['author', 'assistant']) {
    const doc = ok(editDocument(purchase, { allowed: (c) => c.path.join('.') === 'body.name' }))
    const initial = doc.read()
    let visible = true,
      authorized = true
    const propose = doc.reviewer(
      (action, c) => c.path.join('.') === 'body.name' && (action === 'approve' ? authorized : visible),
    )
    const input = (actor: string) => ({
      commandId: actor,
      document: purchase.id,
      scope: 'definition' as const,
      path: ['body', 'name'],
      before: '구매',
      after: actor,
      baseRevision: 0,
    })
    const other = winner === 'author' ? 'assistant' : 'author'
    const draft = input(winner)
    const a = ok(propose(draft)),
      b = ok(propose(input(other)))
    draft.after = 'substitution'
    assert.equal(ok(a.read('diff')).after, winner)
    assert.ok(!('after' in ok(a.read('original'))))
    assert.equal(doc.read(), initial)
    visible = false
    code(a.read('diff'), 'denied')
    code(propose(input('new')), 'denied')
    visible = true
    const late = ok(b.approve()),
      commit = ok(a.approve())
    authorized = false
    code(commit(), 'denied')
    assert.equal(doc.read(), initial)
    authorized = true
    assert.equal(ok(commit()).revision, 1)
    code(late(), 'conflict')
    code(b.read('diff'), 'conflict')
    assert.equal(doc.read().source.body?.name, winner)
    const retry = ok(propose({ ...input(other), before: winner, baseRevision: 1, commandId: 'retry' }))
    assert.equal(ok(retry.read('diff')).before, winner)
    assert.equal(ok(ok(retry.approve())()).revision, 2)
  }
})
test('P3-2 authority lost during preparation discards candidate and prevents re-entrant application', () => {
  let allowed = true,
    discarded = 0
  const doc = ok(editDocument(purchase, { allowed: () => true }))
  const command = {
    document: 'purchase',
    scope: 'definition' as const,
    commandId: 'edit',
    path: ['body', 'name'],
    baseRevision: 0,
    before: '구매',
    after: 'Buy',
  }
  const request = ok(doc.reviewer(() => allowed)(command))
  doc.follow('hud', () => {
    code(doc.apply({ ...command, commandId: 'nested' }), 'conflict')
    allowed = false
    return {
      discard() {
        discarded++
      },
      commit() {
        assert.fail()
      },
    }
  })
  code(ok(request.approve())(), 'conflict')
  assert.equal(discarded, 1)
  assert.equal(doc.read().revision, 0)
})
test('W05 W12 reject malformed numeric input and propagate the cleared view once on teardown', () => {
  const numeric = ui.define({
    kind: 'widget',
    id: 'edit',
    version: 1,
    outputs: { draft: { type: 'record' } },
    body: ui.control('field', {
      role: 'spinbutton',
      min: 0,
      max: 10,
      step: 1,
      value: 5,
      name: 'n',
      outputs: { preview: ui.emit('draft') },
    }),
  })
  const session = open(numeric, { inputs: {}, emit: () => assert.fail() })
  const key = session.read()!.key
  code(session.dispatch(key, 'preview', { value: '6' }), 'type')
  code(session.dispatch(key, 'preview', { value: 5.5 }), 'range')
  const updates: unknown[] = []
  session.subscribe(() => updates.push(session.read()))
  session.dispose()
  session.dispose()
  assert.deepEqual(updates, [null])
  assert.equal(session.inspect().subscriptions, 0)
})

test('W07 quantity inherited from context invalidates a held child even when its final value returns', () => {
  const count = ui.context('quantity')
  const child = ui.define({
    id: 'trigger',
    kind: 'widget',
    version: 1,
    outputs: { press: { type: 'record' } },
    body: ui.control('trigger', {
      name: '구매',
      role: 'button',
      outputs: { activate: ui.emit('press') },
    }),
  })
  const parent = ui.define({
    id: 'shop',
    kind: 'widget',
    version: 1,
    effects: { buy: command },
    body: ui.use('child', ui.ref('kit', 'trigger', 1), {}, { press: ui.request('buy', { count }) }),
  })
  const requests: unknown[] = []
  const plan = ok(ui.compile(parent, { kit: [child] }))
  const s = ok(
    ok(
      plan.prepare(
        {
          id: 'buyer',
          inputs: {},
          context: { quantity: 1 },
          allowed: () => true,
          request: (e) => requests.push(e.args),
        },
        { mode: 'live' },
      ),
    ).commit(),
  )
  const key = s.read()!.children[0].key
  const held = s.begin(key)!
  ok(s.update({}, { quantity: 2 }))
  ok(s.update({}, { quantity: 1 }))
  assert.equal(s.release(held), false)
  const good = s.begin(key)!
  ok(s.update({}, { quantity: 1, accent: 'blue' }))
  assert.equal(s.release(good), true)
  assert.deepEqual(requests, [{ count: 1 }])
  s.dispose()
})

test('P0-B3 unknown actions and invalid input bindings identify the exact authored bytes', () => {
  const child = ui.define({
    id: 'child',
    kind: 'widget',
    version: 1,
    inputs: { price: { type: 'number' } },
    body: ui.text('cost', ui.input('price')),
  })
  const invalid = ui.define({
    id: 'offer',
    kind: 'widget',
    version: 1,
    body: ui.use('price', ui.ref('shop', 'child', 1), { price: '잘못된 값' }),
  })
  for (const format of ['json', 'yaml'] as const)
    for (const [source, expected, token] of [
      [{ ...purchase, effects: {} }, 'ui.reference', 'buy'],
      [invalid, 'ui.type', '잘못된 값'],
    ] as const) {
      const text = ok(ui.write(source, format))
      const result = ui.compile(ok(ui.read(text, format)), { shop: [child] })
      if (result.ok) assert.fail()
      assert.equal(result.error.code, expected)
      assert.equal(result.error.context.document, source.id)
      assert.equal(result.error.context.version, 1)
      assert.equal(result.error.path.at(-1), source.id === 'offer' ? 'price' : 'port')
      const [start, end] = result.error.context.span as number[]
      assert.equal(Buffer.from(text).subarray(start, end).toString().replace(/["']/g, ''), token)
    }
})
