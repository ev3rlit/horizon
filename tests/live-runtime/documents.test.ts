import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openSession, type LiveParams } from 'everlight-engine/live'
import { ui } from 'everlight-engine/ui'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { createLiveModel, createLiveUI } from '../../packages/editor/src/live/documents'
import { talusBars, talusProject } from '../../examples/procedural-modeling/pickup/authoring'
import { read } from '../../examples/procedural-modeling/pickup/parameters'
import { loadPickup, projectTruck } from '../../examples/procedural-modeling/pickup/declarative'
import { ProjectEdits } from '../../examples/procedural-modeling/pickup/project-edits'

test('LC01-03 | use one model history across lost replies, new generations and local input', async (t) => {
  const model = createLiveModel({ open: talusProject('finish') })
  const session = openSession({ session: 'local' })
  t.after(() => session.close())
  const target = session.register(model)
  session.grant('editor', { writer: 'local', permissions: ['read', 'edit'] })
  session.grant('reader', { permissions: ['read'] })
  let id = 0
  const send = async (params: LiveParams, token = 'editor') =>
    (await session.dispatch(
      JSON.stringify({ jsonrpc: '2.0', method: 'live.apply', params: { target, ...params }, id: ++id }),
      token,
    )) as LiveParams
  const request = {
    baseRevision: 0,
    changeId: { writer: 'local', sequence: 1 },
    source: talusBars(read(readModelProjectSync({ packageText: model.source() }))),
  }
  assert.equal((await send(request, 'reader')).error.data.code, 'live.denied')
  const first = await send(request)
  assert.equal(first.result.status, 'applied')
  assert.deepEqual((await send(request)).result, first.result)
  assert.equal((await send({ ...request, baseRevision: 1 })).error.data.code, 'live.conflict')
  const edit = (sequence: number, baseRevision: number) =>
    send({ baseRevision, changeId: { writer: 'local', sequence }, values: { bedLength: 1780 } })
  assert.equal((await edit(2, 0)).result.error.code, 'live.stale')
  assert.equal((await edit(3, 1)).result.revision, 2)
  const next = await send({
    baseRevision: 2,
    changeId: { writer: 'local', sequence: 4 },
    values: { bedDepth: 515 },
  })
  assert.equal(next.result.revision, 3)
  const state = model.observe()
  assert.deepEqual([state.values?.bedLength, state.values?.bedDepth, state.placements], [1780, 515, 200])
  const delivered = model.source()
  session.unregister(target)
  const fresh = createLiveModel({ open: read(readModelProjectSync({ packageText: delivered })) })
  assert.equal(session.register(fresh).generation, 2)
  assert.equal((await send(request)).error.data.code, 'live.generation')
  assert.equal(fresh.observe().revision, 0)
  assert.equal(fresh.source(), delivered)
})

test('LC03 | accepted external changes survive the next ordinary field and a pending drag', async (t) => {
  const model = projectTruck(await loadPickup())
  t.after(model.dispose)
  const edits = new ProjectEdits(
    model,
    () => {},
    (e) => assert.fail(e),
  )
  read(model.document.edit({ bedLength: 1780 }))
  assert.equal(edits.current.bedLength, 1780)
  assert.ok(edits.number('bedDepth', 515))
  assert.equal(edits.current.bedLength, 1780)
  edits.input('bedDepth', 520)
  read(model.document.edit({ bedLength: 1820 }))
  assert.ok(edits.finish())
  assert.deepEqual([edits.current.bedLength, edits.current.bedDepth], [1820, 520])
  const job = read(model.document.stage(read(model.document.propose('bedDepth', 525))))
  const { scope } = edits.state
  assert.equal(
    (
      await model.document.stageSource({
        scope,
        revision: 0,
        changes: [{ op: 'remove', path: 'out.json', beforeDigest: '' }],
      })
    ).ok,
    false,
  )
  assert.equal(read(job.complete()).kind, 'committed')
})

test('LC13-14 | rebind one widget, change input without history, restore the delivery and reject late device acknowledgements', (t) => {
  const owner = createLiveUI()
  t.after(owner.close)
  const proposal = {
    scope: 'definition',
    path: ['body', 'children', 'comparison', 'inputs', 'b'],
    before: ui.input('current'),
    after: ui.input('selected'),
  }
  let n = 0
  const change = (data: LiveParams) =>
    owner.apply({
      target: { generation: 1 },
      baseRevision: owner.observe().revision,
      changeId: { writer: 'test', sequence: ++n },
      ...data,
    })
  const verify = (revision: number, third: number) => {
    const result = owner.observe()
    assert.deepEqual([result.revision, ...result.meters], [revision, 75, 75, third])
  }
  verify(0, 10)
  assert.throws(() => change({ proposal: { ...proposal, path: ['body'] } }))
  verify(0, 10)
  change({ proposal })
  verify(1, 40)
  const packed = owner.source()
  owner.execute({ operation: { kind: 'input', id: 'selected', value: 60 } })
  verify(1, 60)
  assert.deepEqual(owner.source(), packed)
  change({ history: 'undo' })
  verify(2, 10)
  change({ history: 'redo' })
  verify(3, 60)
  const operation = {
    kind: 'display',
    revision: 3,
    inputVersion: 4,
    view: 'A',
    device: 1,
    frame: 1,
    phase: 'failed',
  }
  const changeId = { writer: 'browser', sequence: 1 }
  owner.execute({ operation, changeId })
  assert.equal(owner.observe().views[0].phase, 'failed')
  owner.execute({ changeId, operation: { ...operation, device: 2, phase: 'confirmed' } })
  assert.deepEqual(owner.execute({ changeId, operation: { ...operation, frame: 5 } }).changed, [])
  assert.equal(owner.observe().views[0].phase, 'confirmed')
  assert.throws(() => owner.execute({ operation, changeId: { writer: 'other', sequence: 1 } }))
  assert.equal(owner.disconnect('other'), false)
  assert.equal(owner.disconnect(changeId.writer), true)
  assert.equal(owner.observe().views.length, 0)
  verify(3, 60)
  const restored = createLiveUI('paired', packed)
  t.after(restored.close)
  assert.deepEqual(restored.observe().meters, [75, 75, 40])
  assert.deepEqual(restored.source(), packed)
})

test('LC14 | discard prepared widgets on refusal and isolate synchronous and late failures after commit', async (t) => {
  let refuse = true,
    discarded = 0
  const delayed = Promise.withResolvers<void>()
  const owner = createLiveUI('paired', undefined, {
    guard: () => ({
      discard() {
        discarded++
      },
      commit() {},
    }),
    output() {
      if (refuse) throw Error('unavailable')
      return {
        discard() {},
        commit() {
          throw Error('device')
        },
      }
    },
    late: () => ({
      discard() {},
      commit() {
        void delayed.promise.catch(() =>
          owner.execute({
            operation: {
              kind: 'display',
              phase: 'failed',
              view: 'late',
              device: 1,
              frame: 1,
              inputVersion: 1,
              revision: 1,
            },
            changeId: { writer: 'test', sequence: 3 },
          }),
        )
      },
    }),
  })
  t.after(owner.close)
  const apply = (sequence: number) =>
    owner.apply({
      target: { generation: 1 },
      baseRevision: 0,
      changeId: { writer: 'test', sequence },
      proposal: {
        scope: 'definition',
        path: ['body', 'children', 'comparison', 'inputs', 'b'],
        before: ui.input('current'),
        after: ui.input('selected'),
      },
    })
  assert.throws(() => apply(1))
  assert.equal(discarded, 1)
  assert.deepEqual(owner.observe().meters, [75, 75, 10])
  refuse = false
  assert.deepEqual(apply(2).failedViews, ['output'])
  assert.deepEqual(owner.observe().views, [])
  delayed.reject(Error('lost after publication'))
  await new Promise((resolve) => setImmediate(resolve))
  const after = owner.observe()
  assert.deepEqual([after.revision, after.inputVersion, ...after.meters], [1, 1, 75, 75, 40])
  assert.equal(after.views[0].phase, 'failed')
})

test('LC14 | revoked authority cancels staged source without creating history', async (t) => {
  const model = createLiveModel({ open: talusProject('chassis') })
  t.after(model.close)
  const original = model.source()
  const source = talusBars(read(readModelProjectSync({ packageText: original })))
  await assert.rejects(
    model.apply({ baseRevision: 0, source }, () => {
      throw Error('live.denied')
    }),
    /live.denied/,
  )
  assert.equal(model.source(), original)
  assert.equal(model.observe().canUndo, false)
})
