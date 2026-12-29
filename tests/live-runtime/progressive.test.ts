import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { openSession, parseLiveJSON, type LiveOwner, type LiveParams } from 'everlight-engine/live'
import { ui } from 'everlight-engine/ui'
import { uiProposals, bindUIProposals, editDocument } from 'everlight-engine/ui/authoring'
import { ok } from 'everlight-engine/result'
import { progressHost } from '../../packages/engine/src/live/progress'
import { createLiveModel, createLiveUI } from '../../packages/editor/src/live/documents'
import { motorcycle, motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design'
import { wheels } from '../../examples/procedural-modeling/motorcycle/wheels'
import { fixtures } from '../../examples/procedural-modeling/motorcycle/fixtures'
import { catalog, segmented } from '../../examples/interface-v3/fleet'
import { publish } from '../../examples/interface-v3/publish'

const start = {
  kind: 'start',
  input: 'open',
  binding: 'modelParts',
  partition: 'sections',
  sections: [],
}
const uiStart = { ...start, binding: 'uiProposals', partition: 'chunk', size: 1 }
const comparison = {
  id: 'compare',
  proposal: {
    scope: 'definition',
    path: ['body', 'children', 'comparison', 'inputs', 'b'],
    before: ui.input('current'),
    after: ui.input('selected'),
  },
}
const change = { kind: 'append', section: 'meter', items: [comparison] }
function fixture(t: TestContext, owner: LiveOwner, options = {}) {
  const session = openSession({ session: 'direct', ...options })
  t.after(() => session.close())
  const target = session.register(owner)
  for (const writer of ['author', 'peer'])
    session.grant(writer, { writer, permissions: ['read', 'edit', 'input'] })
  session.grant('reader', { permissions: ['read'] })
  let id = 0
  async function call(verb: string, body: LiveParams = {}, token = 'author') {
    const params = verb === 'list' ? {} : { target, ...body }
    return (await session.dispatch(
      JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'live.' + verb, params }),
      token,
    )) as LiveParams
  }
  async function state(token = 'author') {
    return (await call('observe', {}, token)).result
  }
  async function write(body: LiveParams, token = 'author') {
    const { writer, nextSequence, revision } = await state(token)
    const operation = 'operation' in body
    const params = {
      changeId: { writer, sequence: nextSequence },
      ...(!operation && { baseRevision: revision }),
      ...body,
    }
    const { result, error } = await call(operation ? 'execute' : 'apply', params, token)
    assert.ok(!error, JSON.stringify(error))
    return result as LiveParams
  }
  async function step(cmd: LiveParams, token = 'author') {
    const { progress, nextSequence } = await state(token)
    const opening = cmd.kind === 'start'
    return write(
      {
        progress: {
          run: opening ? nextSequence : progress.run,
          expectedVersion: opening ? 0 : progress.version,
          ...cmd,
        },
      },
      token,
    )
  }
  return { session, call, write, step, state, target }
}

test('PC08a–c | candidate and author-only handles follow the document, with separate user edits and one publication', async (t) => {
  const owner = createLiveModel({ id: 'ember', open: motorcycleProject('body') })
  const { step, state, write, call } = fixture(t, owner)
  const initial = owner.source()
  const info = (await call('list')).result.targets[0]
  assert.equal(info.capabilities.progressive.preview, true)
  assert.equal((await step(start)).progress.state, 'waiting')
  const add = (n: number) => ({
    kind: 'append',
    section: 'finish',
    items: [fixtures[n]],
    ...(n < 2 && { more: true }),
  })
  const query = (previewId?: string, token = 'reader') =>
    call('query', { query: { progress: { run: 1, previewId } } }, token)
  const first = await step(add(0))
  assert.equal(first.progress.outcome, 'preview')
  const old = first.progress.previewId
  assert.equal((await query(old)).result.placements, 99)
  assert.equal((await query()).error.data.code, 'live.writer')
  assert.equal((await step({ kind: 'next' }, 'peer')).error.code, 'live.writer')
  assert.equal((await step(start, 'peer')).error.code, 'live.busy')
  assert.equal((await step({ kind: 'next', expectedVersion: 1 })).error.code, 'live.stale')
  assert.equal(owner.source(), initial)
  assert.equal((await state('reader')).progress.pending, undefined)
  assert.equal((await write({ values: { saddleHeight: 840 } }, 'peer')).revision, 1)
  const base = owner.source()
  const { previewId, pending } = (await query(undefined, 'author')).result
  assert.notEqual(old, previewId)
  assert.equal((await query(old)).error.data.code, 'live.stale')
  const refreshed = (await query(previewId)).result
  assert.equal(refreshed.revision, 1)
  assert.equal(JSON.parse(refreshed.files[0].text).values.saddleHeight, 840)
  const item: LiveParams = structuredClone(fixtures[0])
  const point = item.definition.result.compose[1][4].find((p: number[]) => p[1] === 103 && p[2] === 6)
  point[1] = 110
  const revise = (beforeDigest: string) => ({
    kind: 'revise',
    edits: [{ key: pending[0].key, beforeDigest, item }],
  })
  assert.equal((await step(revise('old'))).status, 'rejected')
  assert.equal((await state()).progress.previewId, previewId)
  assert.equal((await step(revise(pending[0].digest))).progress.outcome, 'preview')
  assert.equal((await step(add(1))).progress.outcome, 'preview')
  assert.equal(owner.source(), base)
  const before = await state()
  const params = {
    baseRevision: 1,
    changeId: { writer: 'author', sequence: before.nextSequence },
    progress: { run: 1, expectedVersion: before.progress.version, ...add(2) },
  }
  const finish = (await call('apply', params)).result
  assert.deepEqual(
    [finish.revision, finish.progress.historyAdded, owner.observe().placements],
    [2, 2, 112],
  )
  assert.deepEqual((await call('apply', params)).result, finish)
  assert.deepEqual((await call('query', { receipt: params.changeId })).result, finish)
  const modified = owner.source()
  await write({ history: 'undo' })
  assert.equal(owner.observe().progress?.state, 'paused')
  assert.notEqual(owner.source(), modified)
  assert.equal(owner.observe().placements, 112)
  await write({ history: 'undo' })
  assert.equal(owner.source(), base)
  await write({ history: 'undo' })
  assert.equal(owner.source(), initial)
})

test('PC05/10 | unopened candidate, writer revocation, replacement owner and scoped model references', async (t) => {
  const model = createLiveModel({ id: 'ember' })
  const { step, state, session, call, target } = fixture(t, model)
  const open = { ...start, assembly: motorcycle }
  assert.equal((await step(open)).revision, null)
  const part = { kind: 'append', section: 'wheels', items: [wheels[0]], more: true }
  const preview = (await step(part)).progress.previewId
  assert.ok(preview)
  assert.equal((await call('query', { source: true })).error.data.code, 'live.closed')
  assert.equal(
    (await call('query', { query: { progress: { run: 1, previewId: preview } } }, 'reader')).result
      .placements,
    4,
  )
  session.revoke('author')
  assert.equal((await state('peer')).progress, undefined)
  assert.equal(
    (await call('query', { query: { progress: { run: 1, previewId: preview } } }, 'reader')).error.data
      .code,
    'live.stale',
  )
  const row = { id: 'wheels', items: wheels }
  const first = await step({ ...open, sections: [row] }, 'peer')
  assert.deepEqual([first.revision, first.progress.state], [null, 'ready'])
  assert.equal((await step({ kind: 'next' }, 'peer')).revision, 0)
  assert.deepEqual([model.observe().canUndo, model.observe().placements], [false, 30])
  session.unregister(target)
  assert.equal(session.register(createLiveModel({ id: 'ember' })).generation, 2)
  assert.equal((await call('observe', {}, 'peer')).error.data.code, 'live.generation')
  const valid = { target, progress: part }
  assert.doesNotThrow(() => parseLiveJSON(JSON.stringify([{ method: 'live.apply', params: valid }])))
  for (const bad of [
    { prototype: { call: 'x' } },
    { target, progress: { ...part, prototype: { call: 'x' } } },
    { ...valid, target: { ...target, kind: 'ui' } },
    ...[{ call: 'x', extra: 1 }, { call: 'x', with: { prototype: 0 } }, { constructor: 'x' }, 'x'].map(
      (prototype) => ({ target, progress: { ...part, items: [{ prototype }] } }),
    ),
  ])
    assert.throws(() => parseLiveJSON(JSON.stringify(bad)))
  assert.throws(() => parseLiveJSON('{"prototype":0,"prototype":1}'))
  assert.throws(() => parseLiveJSON('{"__proto__":0}'))
})

test('PC11 | the same chunk(1) policy rebinds one widget, while runtime inputs stay out of history and delivery', async (t) => {
  const widget = createLiveUI()
  const { step, write } = fixture(t, widget)
  const check = (revision: number, inputVersion: number, third: number) => {
    const s = widget.observe()
    assert.deepEqual([s.revision, s.inputVersion, ...s.meters], [revision, inputVersion, 75, 75, third])
  }
  check(0, 0, 10)
  const both = [comparison, { ...comparison, id: 'second' }]
  assert.equal(
    (await step({ ...uiStart, sections: [{ id: 'test', items: both }], size: 2 })).status,
    'rejected',
  )
  check(0, 0, 10)
  const begin = await step(uiStart)
  assert.equal(begin.progress.state, 'waiting')
  assert.equal((await step(change)).progress.historyAdded, 1)
  check(1, 1, 40)
  const source = widget.source()
  await write({ operation: { kind: 'input', id: 'selected', value: 60 } })
  check(1, 2, 60)
  assert.deepEqual(widget.source(), source)
  await write({ history: 'undo' })
  check(2, 3, 10)
  await write({ history: 'redo' })
  check(3, 4, 60)
  const restored = createLiveUI('preview', widget.source())
  t.after(restored.close)
  assert.deepEqual(restored.observe().meters, [75, 75, 40])
})

test('PC10/11 | invalid envelopes never enter the ledger and losing authority while preparing a view discards that view', async (t) => {
  let discarded = 0
  const widget = createLiveUI('paired', undefined, {
    output() {
      session.revoke('author')
      return {
        commit() {
          assert.fail('revoked')
        },
        discard() {
          discarded++
        },
      }
    },
  })
  const { session, step, call, state } = fixture(t, widget)
  const progress = { ...uiStart, run: 1, expectedVersion: 0 }
  const p = { baseRevision: 0, changeId: { writer: 'author', sequence: 1 }, progress }
  for (const request of [
    { ...p, history: 'undo' },
    { ...p, baseRevision: null },
    { ...p, progress: { ...progress, extra: 1 } },
    { ...p, progress: { ...progress, partition: 'each' } },
    { ...p, progress: { ...progress, size: 0 } },
  ]) {
    assert.equal((await call('apply', request)).error.code, -32602)
  }
  assert.equal((await call('apply', p, 'reader')).error.data.code, 'live.denied')
  assert.equal((await state()).nextSequence, 1)
  assert.equal((await step(uiStart)).progress.run, 1)
  assert.equal((await step(change)).status, 'rejected')
  assert.equal(discarded, 1)
  assert.equal((await state('reader')).progress, undefined)
  assert.equal(widget.observe().revision, 0)
})

test('PC10 | accepted response, compact and expired receipts never replay a published edit', async (t) => {
  const widget = createLiveUI()
  const gate = Promise.withResolvers<void>()
  const { step, call, state } = fixture(
    t,
    {
      ...widget,
      async apply(p, guard) {
        if (p.progress?.kind === 'next') await gate.promise
        return widget.apply(p, guard)
      },
    },
    { waitMs: 5, history: 2 },
  )
  const items = Array.from({ length: 380 }, (_, index) => ({ ...comparison, id: 'binding' + index }))
  const begin = await step({ ...uiStart, sections: [{ id: 'meter', items }] })
  assert.equal(begin.status, 'applied')
  assert.equal(begin.progress, undefined)
  const recovered = (await call('query', { query: { progress: { run: 1 } } })).result
  assert.equal(recovered.pending.length, 380)
  const request = {
    baseRevision: 0,
    changeId: { writer: 'author', sequence: 2 },
    progress: { kind: 'next', run: 1, expectedVersion: recovered.version },
  }
  const accepted = (await call('apply', request)).result
  assert.equal(accepted.status, 'accepted')
  assert.deepEqual((await call('apply', request)).result, accepted)
  const receipt = async () => (await call('query', { receipt: request.changeId })).result
  assert.deepEqual(await receipt(), accepted)
  gate.resolve()
  await new Promise((r) => setImmediate(r))
  assert.equal((await receipt()).status, 'applied')
  assert.equal(widget.observe().revision, 1)
  await step({ kind: 'pause' })
  await step({ kind: 'resume' })
  assert.equal((await receipt()).status, 'expired')
  assert.equal((await call('apply', request)).result.status, 'expired')
  assert.equal((await state()).revision, 1)
})

test('PC10 | a blocked next publishes its new progress state without changing the document', async (t) => {
  const { state, step } = fixture(t, createLiveUI())
  const illegal = { ...comparison, proposal: { ...comparison.proposal, path: ['body'] } }
  await step({ ...uiStart, sections: [{ id: 'bad', items: [illegal] }] })
  const before = await state()
  assert.equal((await step({ kind: 'next' })).status, 'rejected')
  const after = await state()
  assert.deepEqual(
    [after.cursor, after.revision, after.progress.state],
    [before.cursor + 1, 0, 'blocked'],
  )
})

test('PC10 | legacy owners are never passed unadvertised commands or progress queries', async (t) => {
  const { call } = fixture(t, {
    kind: 'ui',
    id: 'legacy',
    observe: () => ({ revision: 0 }),
    apply() {
      assert.fail()
    },
    query() {
      assert.fail()
    },
  })
  const params = {
    progress: { ...uiStart, run: 1, expectedVersion: 0 },
    baseRevision: 0,
    changeId: { writer: 'author', sequence: 1 },
  }
  assert.equal((await call('apply', params)).error.data.code, 'live.unsupported')
  assert.equal(
    (await call('query', { query: { progress: { run: 1 } } })).error.data.code,
    'live.unsupported',
  )
})

test('PC07/10 | losing a commit receipt keeps the host uncertain and does not repeat the effect', async (t) => {
  let effects = 0
  const host = progressHost(uiProposals, () => ({
    read: () => ({ revision: effects }),
    async prepare() {
      return ok({})
    },
    discard() {},
    commit() {
      effects++
      throw Error('lost response')
    },
  }))
  const { state, step, call } = fixture(t, {
    kind: 'ui',
    id: 'unknown',
    capabilities: { progressive: host.capabilities },
    apply: (p, guard) => host.apply(p, guard!),
    observe: () => ({ revision: effects, progress: host.observe() }),
    close: host.close,
  })
  await step({ ...uiStart, sections: [{ id: 'meter', items: [comparison] }] })
  const request = {
    baseRevision: 0,
    changeId: { writer: 'author', sequence: 2 },
    progress: { kind: 'next', run: 1, expectedVersion: 1 },
  }
  const lost = (await call('apply', request)).result
  assert.equal(lost.status, 'unknown')
  const uncertain = (await state()).progress
  assert.equal(uncertain.state, 'uncertain')
  assert.deepEqual((await call('query', { receipt: request.changeId })).result, lost)
  assert.deepEqual((await call('apply', request)).result, lost)
  assert.equal((await step({ kind: 'next' })).status, 'rejected')
  assert.deepEqual((await state()).progress, uncertain)
  assert.equal(effects, 1)
})

test('PC10 | a finished run releases its binding and retains only its last report until replaced', async (t) => {
  const { call, step, state } = fixture(t, createLiveUI())
  await step(uiStart)
  await step(change)
  const done = await step({ kind: 'end' })
  assert.equal(done.progress.state, 'done')
  const progress = { run: 1 }
  assert.deepEqual((await call('query', { query: { progress } })).result, done.progress)
  assert.equal((await call('query', { query: { progress } }, 'peer')).error.data.code, 'live.writer')
  const next = await step(uiStart)
  assert.equal(next.progress.run, 4)
  assert.equal((await call('query', { query: { progress } })).error.data.code, 'live.stale')
  const stale = await step({ kind: 'next', run: 1 })
  assert.equal(stale.error.code, 'live.stale')
  assert.equal((await state()).progress.run, 4)
  assert.equal((await step({ kind: 'stop' })).progress.state, 'stopped')
})

test('PC11 | a prepared UI edit can only be published once by the binding that reviewed it', async () => {
  const { catalog: widgets } = publish({ ...catalog, consumer: [segmented] }, segmented)
  const definition = widgets.garage.find((d) => d.id === 'paired')!
  const doc = editDocument(definition, { catalog: widgets, allowed: () => true })
  assert.ok(doc.ok)
  const owner = bindUIProposals(doc.value),
    foreign = bindUIProposals(doc.value)
  const item = uiProposals.schema.parse({
    id: 'compare',
    proposal: { ...comparison.proposal, before: ui.input('selected'), after: ui.input('current') },
  })
  const prepare = async () => {
    const result = await owner.prepare(owner.read(), {
      initial: [{ key: 'compare', item }],
      revisions: [],
    })
    assert.ok(result.ok)
    return result.value
  }
  const discarded = await prepare()
  owner.discard(discarded)
  assert.equal(owner.commit(discarded).ok, false)
  const token = await prepare()
  assert.deepEqual(Object.keys(token), [])
  assert.equal(foreign.commit(token).ok, false)
  assert.equal(owner.commit({}).ok, false)
  assert.equal(owner.read().revision, 0)
  assert.ok(owner.commit(token).ok)
  assert.equal(owner.commit(token).ok, false)
  assert.equal(owner.read().revision, 1)
})
