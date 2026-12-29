import test from 'node:test'
import assert from 'node:assert/strict'
import { openSession, createLiveGame, type LivePeer, type LiveTarget } from 'everlight-engine/live'
const call = (verb: string, params: unknown, id = 1) => ({
  jsonrpc: '2.0',
  id,
  method: 'live.' + verb,
  params,
})
function fixture() {
  const session = openSession({ session: 'test', history: 2 })
  const target = session.register(createLiveGame('training'))
  session.grant('author', { writer: 'rule', permissions: ['read', 'state', 'play'] })
  session.grant('observer', { permissions: ['read'], targets: [target] })
  session.grant('player', { writer: 'player', permissions: ['read', 'play'], operations: ['damage'] })
  const send = async (verb: string, params: unknown, token = 'author', peer?: LivePeer) =>
    (await session.dispatch(JSON.stringify(call(verb, params)), token, peer)) as any
  function hit(sequence: number, other: LiveTarget = target) {
    return {
      target: other,
      changeId: { writer: 'rule', sequence },
      operation: { kind: 'event', id: 'damage', value: 1 },
    }
  }
  return { session, target, send, hit }
}

test('LR06 · timing hooks cannot change a decision or count a retry as a second commit', async (t) => {
  const { session, send, hit } = fixture()
  t.after(session.close)
  const events: string[] = []
  const peer: LivePeer = {
    id: 'timing',
    kind: 'http',
    send() {},
    onClose() {},
    mark(phase, order) {
      events.push(phase + ' ' + order)
      throw Error('fault in observer')
    },
  }
  const execute = (p: unknown) => send('execute', p, 'author', peer)
  const original = await execute(hit(1))
  assert.equal(original.result.observed.Hero.hp, 99)
  assert.deepEqual(await execute(hit(1)), original)
  assert.equal(
    (
      await execute({
        ...hit(2),
        operation: { kind: 'state', id: 'trainingHealth', value: 98, expected: 100 },
      })
    ).result.status,
    'rejected',
  )
  assert.deepEqual(events, ['accepted 1', 'committed 1', 'accepted 2'])
})

test('LR01/02 · invalid envelopes and untracked writes cannot touch an owner', async (t) => {
  const { session, send, target, hit } = fixture()
  t.after(() => session.close())
  const dispatch = async (text: string) => (await session.dispatch(text, 'author')) as any
  for (const text of ['{', '{"key":1,"k\\u0065y":2}', '{"n":1e999}', '{"__proto__":42}'])
    assert.equal((await dispatch(text)).error.code, -32700)
  assert.equal((await dispatch('[]')).error.code, -32600)
  const write = { ...call('execute', hit(1)), id: undefined }
  assert.equal(await dispatch(JSON.stringify([write, { ...write, method: 'unknown' }])), undefined)
  const replies = await dispatch(
    JSON.stringify([
      write,
      7,
      call('nothing', {}, 2),
      call('observe', { target, extra: 1 }, 3),
      call('observe', { target }, 4),
    ]),
  )
  assert.deepEqual(
    replies.map((r: any) => r.error?.code ?? r.result.hp),
    [-32600, -32601, -32602, 100],
  )
  assert.equal((await send('execute', hit(1), 'observer')).error.data.code, 'live.denied')
  assert.equal(
    (
      await send(
        'execute',
        {
          ...hit(1),
          changeId: { writer: 'player', sequence: 1 },
          operation: { kind: 'state', id: 'trainingHealth', expected: 100, value: 7 },
        },
        'player',
      )
    ).error.data.code,
    'live.denied',
  )
  assert.equal((await send('observe', { target })).result.nextSequence, 1)
  assert.equal((await send('observe', { target }, 'observer')).result.writer, undefined)
  assert.equal(
    (await send('query', { target, receipt: hit(1).changeId }, 'player')).error.data.code,
    'live.writer',
  )
  assert.equal((await send('execute', hit(2))).error.data.code, 'live.order')
  assert.throws(() => session.register(createLiveGame('training')), /live.duplicate/)
  session.unregister(target)
  const next = session.register(createLiveGame('training'))
  assert.equal(next.generation, 2)
  assert.equal((await send('execute', hit(1))).error.data.code, 'live.generation')
  assert.equal((await send('list', {}, 'observer')).result.targets.length, 0)
  assert.equal((await send('observe', { target: next })).result.hp, 100)
})

test('LR03 · replay precedes preconditions and rejected operations consume exactly one sequence', async (t) => {
  const { session, target, send, hit } = fixture()
  t.after(() => session.close())
  const first = (await send('execute', hit(1))).result
  assert.equal(first.observed.Hero.hp, 99)
  assert.deepEqual((await send('execute', hit(1))).result, first)
  const state = {
    ...hit(2),
    operation: { kind: 'state', id: 'trainingHealth', expected: 100, value: 60 },
  }
  const rejected = (await send('execute', state)).result
  assert.deepEqual([rejected.status, rejected.error.code], ['rejected', 'live.stale'])
  assert.deepEqual((await send('query', { target, receipt: state.changeId })).result, rejected)
  assert.equal((await send('execute', hit(2))).error.data.code, 'live.conflict')
  await send('execute', hit(3))
  assert.equal((await send('execute', hit(1))).result.status, 'expired')
  assert.equal((await send('observe', { target })).result.hp, 98)
})

test('LR09/12 · subscriptions, a failed view, replacement and revocation are local', async () => {
  const { session, target, send, hit } = fixture()
  const updates: unknown[] = []
  const peer: LivePeer = {
    id: 'view',
    kind: 'ws',
    onClose() {},
    send(note) {
      updates.push(note)
    },
  }
  await send('subscribe', { target }, 'observer', peer)
  await send('subscribe', { target }, 'observer', {
    ...peer,
    send() {
      throw Error('offline')
    },
  })
  assert.equal((await send('execute', hit(1))).result.status, 'applied')
  assert.equal(session.inspect().subscriptions, 1)
  assert.equal(updates.length, 1)
  const next = await send('subscribe', { target, cursor: 0 }, 'observer', peer)
  assert.equal(next.result.reset, true)
  assert.equal(next.result.snapshot.hp, 99)
  assert.equal(
    (await send('unsubscribe', { target, subscriptionId: next.result.subscriptionId })).error.data.code,
    'live.denied',
  )
  session.revoke('observer')
  await send('execute', hit(2))
  assert.equal(updates.length, 1)
  session.close()
  assert.deepEqual(session.inspect(), { owners: 0, subscriptions: 0, grants: 0, bytes: 0 })
})

test('LR03 · slow preparation serializes writers, preserves pending entries and rechecks authority', async () => {
  const s = openSession({ session: 'serial', waitMs: 5 })
  let finish!: () => void,
    calls = 0
  const gate = new Promise<void>((ok) => {
    finish = ok
  })
  const target = s.register({
    kind: 'model',
    id: 'doc',
    observe: () => ({ revision: 0 }),
    async apply() {
      calls++
      await gate
    },
  })
  for (const writer of ['one', 'two']) s.grant(writer, { writer, permissions: ['read', 'edit'] })
  const run = (writer: string) =>
    s.dispatch(
      JSON.stringify(
        call('apply', { target, baseRevision: 0, changeId: { writer, sequence: 1 }, history: 'undo' }),
      ),
      writer,
    ) as Promise<any>
  const pending = await Promise.all([run('one'), run('one'), run('two')])
  assert.equal(pending[0].result.status, 'accepted')
  assert.equal(pending[2].result.order, 2)
  assert.equal(calls, 1)
  s.revoke('two')
  finish()
  await new Promise((ok) => setImmediate(ok))
  assert.equal((await run('one')).result.status, 'applied')
  assert.equal(calls, 1)
  s.close()
})

test('LR12 · closing a generation releases unresolved calls and late callbacks cannot edit its successor', async () => {
  const session = openSession({ session: 'close' })
  let start!: () => void, resolve!: () => void
  const entered = new Promise<void>((done) => {
    start = done
  })
  const gate = new Promise<void>((done) => {
    resolve = done
  })
  let commits = 0
  const owner = {
    kind: 'model' as const,
    id: 'stage',
    observe: () => ({ revision: 0 }),
    async apply(_: unknown, guard?: () => void) {
      start()
      await gate
      guard?.()
      commits++
    },
  }
  const target = session.register(owner)
  session.grant('tool', { writer: 'tool', permissions: ['read', 'edit'] })
  const data = { target, baseRevision: 0, changeId: { writer: 'tool', sequence: 1 }, values: { x: 1 } }
  const execute = session.dispatch(JSON.stringify(call('apply', data)), 'tool')
  await entered
  session.unregister(target)
  assert.equal(session.inspect().bytes, 0)
  assert.equal(session.register(owner).generation, 2)
  assert.equal(((await execute) as any).result.status, 'unknown')
  resolve()
  await new Promise((ok) => setImmediate(ok))
  assert.equal(commits, 0)
  const result = (await session.dispatch(JSON.stringify(call('list', {})), 'tool')) as any
  assert.equal(result.result.methods['live.apply'].params.type, 'object')
  assert(!result.result.methods['live.execute'])
  session.close()
})
