import assert from 'node:assert/strict'
import test from 'node:test'
import { memoryStore, type SaveStore } from '../packages/engine/src/persistence/store'
import { err, issue, type Result } from '../packages/engine/src/result'
import { take } from './world-hosting/h2-fixed'
import { command, durablePlan, get, stocktake } from './world-hosting/durable'
import { replica } from '../packages/engine/src/network'
import { ref } from '../packages/engine/src/composition'

function expectFailure(r: Result<unknown>, code?: string) {
  assert.equal(r.ok, false)
  if (code) assert.equal(r.error.code, code)
}

test('H3-A · volatile entry points cannot bypass a durable declaration and an uncommitted reservation is private', async () => {
  const p = durablePlan(),
    store = memoryStore()
  assert.equal(p.report[0].recoverable, true)
  expectFailure(p.open('persistent', 'Shop'))
  expectFailure(p.openGroup([{ type: 'persistent', roomId: 'Shop' }]))
  let release!: () => void, hit!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const reached = new Promise<void>((resolve) => {
    hit = resolve
  })
  const delayed: SaveStore = {
    ...store,
    async write(key, revision, text) {
      if (revision === 2) {
        hit()
        await held
      }
      return store.write(key, revision, text)
    },
  }
  const room = take(
    await p.openDurable('persistent', 'Shop', { store: delayed, mode: 'create', seed: 71 }),
  )
  try {
    const who = take(await room.join('customer', 'Ada'))
    const original = command(who, 1, 'buy', 2)
    const mutable = { ...original }
    let done = false
    const response = room.exchange('customer', mutable).then((r) => {
      done = true
      return take(r)
    })
    mutable.value = 3
    await reached
    assert.equal(done, false)
    const before = take(await store.read('hosting/rooms/Shop'))!
    assert.equal(JSON.parse(before.text).state.reservations.length, 0)
    release()
    assert.equal((await response).kind, 'accepted')
    assert.deepEqual(await stocktake(room), [8, 20, 0])
    assert.equal(take(await room.exchange('customer', original)).kind, 'accepted')
    expectFailure(await room.exchange('customer', mutable), 'network.conflict')
    assert.equal(take(await room.inspect()).revision, 3)
    take(await room.step())
    assert.deepEqual(await stocktake(room), [6, 12, 2])
    assert.equal(take(await room.inspect()).outbox.length, 1)
    const final = take(await get(room, who, original))
    assert.ok(final.kind === 'final' && final.status === 'applied')
    assert.equal(final.inputUs, 0)
    assert.deepEqual(final.point, { steps: 1, positionUs: 8333 })
    assert.deepEqual(take(await room.exchange('customer', original)), final)
  } finally {
    release()
    take(await room.close())
  }
})

for (const after of [false, true])
  for (const phase of ['accept', 'finish']) {
    test(
      'H3-A/C · lost ' +
        phase +
        ' response ' +
        (after ? 'after' : 'before') +
        ' CAS requires fresh ownership',
      async () => {
        const p = durablePlan(),
          store = memoryStore()
        const fault: SaveStore = {
          ...store,
          async write(k, v, text) {
            if (v !== (phase === 'accept' ? 2 : 3)) return store.write(k, v, text)
            if (after) take(await store.write(k, v, text))
            return err(issue('save.write'))
          },
        }
        const room = take(await p.openDurable('persistent', 'Shop', { mode: 'create', store: fault }))
        const who = take(await room.join('customer', 'Ada')),
          q = command(who, 1, 'buy', 2)
        const result = await room.exchange('customer', q)
        if (phase === 'finish') {
          take(result)
          expectFailure(await room.step())
        } else expectFailure(result)
        expectFailure(await room.inspect(), 'hosting.closed')
        expectFailure(await room.poll('customer', 'Ada'))
        expectFailure(await room.flush(() => assert.fail()))
        const next = take(await p.openDurable('persistent', 'Shop', { mode: 'resume', store }))
        try {
          const b = take(await next.join('customer', 'Ada', who.scope.participantId))
          expectFailure(await next.exchange('customer', q), 'hosting.stale')
          const previous = take(await get(next, b, q))
          assert.equal(
            previous.kind,
            phase === 'accept' && !after
              ? 'notAccepted'
              : phase === 'finish' && after
                ? 'final'
                : 'accepted',
          )
          if (previous.kind === 'notAccepted')
            take(await next.exchange('customer', command(b, 1, 'buy', 2)))
          if (previous.kind !== 'final') take(await next.step())
          assert.deepEqual(await stocktake(next), [6, 12, 2])
          assert.equal(take(await next.inspect()).outbox.length, 1)
        } finally {
          take(await next.close())
        }
      },
    )
  }

test('H3-B · overflow discards only the candidate, partial delivery does not acknowledge a revision', async () => {
  const store = memoryStore(),
    p = durablePlan()
  let r = take(await p.openDurable('persistent', 'North', { mode: 'create', store, maxOutputs: 1 }))
  const c = take(await r.join('customer', 'Ada'))
  for (const n of [1, 2]) take(await r.exchange('customer', command(c, n, 'buy', 1)))
  expectFailure(await r.step(), 'hosting.capacity')
  assert.deepEqual(await stocktake(r), [8, 20, 0])
  assert.equal(take(await r.inspect()).participants[0].finalizedThrough, 0)
  take(await r.close())
  r = take(await p.openDurable('persistent', 'North', { mode: 'resume', store, maxOutputs: 2 }))
  try {
    take(await r.step())
    const keys = new Set<string>()
    expectFailure(
      await r.flush((o) => {
        if (o.index === 1) throw Error('disconnect')
        keys.add(JSON.stringify(o))
      }),
    )
    const old = take(await r.inspect())
    assert.equal(old.acknowledged, 0)
    assert.equal(old.outbox.length, 2)
    assert.equal(
      take(
        await r.flush((o) => {
          keys.add(JSON.stringify(o))
        }),
      ),
      2,
    )
    assert.equal(keys.size, 2)
    assert.equal(take(await r.inspect()).acknowledged, old.outbox[0].revision)
    assert.equal(take(await r.flush(() => assert.fail())), 0)
  } finally {
    take(await r.close())
  }
})

test('H3-D · reserved step 13 survives a closed step, debt survives downtime, sample replay never pays twice', async () => {
  for (const source of ['virtual', 'realtime'] as const) {
    let now = 7000000
    const store = memoryStore(),
      p = durablePlan(source)
    const open = async (mode: 'create' | 'resume') =>
      take(await p.openDurable('persistent', 'Shop', { mode, store, nowUs: () => now, seed: 71 }))
    let r = await open('create')
    try {
      const who = take(await r.join('customer', 'Ada'))
      now += 99999
      take(await r.exchange('customer', command(who, 1, 'buy', 2)))
      now++
      const q = command(who, 2, 'buy', 1)
      take(await r.exchange('customer', q))
      const sample = { source, seq: 1, atUs: now }
      const head = take(await r.sample(sample, 1))
      assert.equal(head.steps, 1)
      take(await r.close())
      now += 90000000
      r = await open('resume')
      assert.deepEqual(take(await r.sample(sample)), head)
      assert.equal(take(await r.drain()).steps, 12)
      assert.deepEqual(await stocktake(r), [6, 12, 2])
      const pos = take(await r.inspect())
      assert.deepEqual(
        [pos.participants[0].acceptedThrough, pos.participants[0].finalizedThrough],
        [2, 1],
      )
      take(await r.close())
      r = await open('resume')
      const next = take(await r.join('customer', 'Ada', who.scope.participantId))
      assert.equal(take(await get(r, next, q)).kind, 'accepted')
      now += 8333
      take(await r.sample({ source, seq: 2, atUs: now }))
      assert.deepEqual(await stocktake(r), [5, 8, 3])
      assert.deepEqual(
        take(await r.inspect()).outbox.map((o) => o.output.value),
        [2, 1],
      )
      assert.equal(take(await get(r, next, q)).kind, 'final')
    } finally {
      take(await r.close())
    }
  }
})

test('H3-D · pause at the sample boundary survives takeover without spending or losing carried time', async () => {
  for (const source of ['virtual', 'realtime'] as const) {
    const store = memoryStore(),
      p = durablePlan(source)
    let now = 0
    const open = async (mode: 'create' | 'resume') =>
      take(await p.openDurable('persistent', 'North', { mode, store, nowUs: () => now }))
    let r = await open('create')
    try {
      const who = take(await r.join('customer', 'Ada'))
      now = 8333
      const order = command(who, 1, 'buy', 2)
      take(await r.exchange('customer', order))
      now = 100000
      const stop = { source, seq: 1, atUs: now, pause: ['North'] }
      expectFailure(await r.sample({ ...stop, pause: ['South'] }), 'hosting.owner')
      expectFailure(await r.sample({ ...stop, resume: ['North'] }), 'hosting.conflict')
      const first = take(await r.sample(stop, 1))
      assert.deepEqual(first, { seq: 1, steps: 1, positionUs: 8333, elapsedUs: 100000 })
      assert.equal(take(await r.inspect()).paused, true)
      assert.equal(take(await r.exchange('customer', order)).kind, 'accepted')
      expectFailure(await r.exchange('customer', command(who, 2, 'buy', 1)), 'hosting.paused')
      take(await r.close())
      now += 90000000
      r = await open('resume')
      assert.deepEqual(take(await r.sample({ ...stop, resume: [] })), first)
      assert.equal(take(await r.inspect()).paused, true)
      assert.equal(take(await r.drain()).steps, 1)
      now += 100000
      const wait = { source, seq: 2, atUs: now }
      expectFailure(await r.sample({ ...wait, pause: ['North'] }), 'hosting.paused')
      assert.deepEqual(take(await r.sample(wait)), { ...first, seq: 2 })
      now += 100000
      const start = take(await r.sample({ source, seq: 3, atUs: now, resume: ['North'] }))
      assert.deepEqual(start, { ...first, seq: 3 })
      assert.equal(take(await r.inspect()).paused, false)
      assert.equal(take(await r.drain()).steps, 12)
      assert.deepEqual(await stocktake(r), [6, 12, 2])
      assert.equal(take(await r.inspect()).outbox.length, 1)
    } finally {
      take(await r.close())
    }
  }
})

test('H3-D · neutral decision with zero budget, then restore the held value and consume a press once', async () => {
  const store = memoryStore(),
    p = durablePlan('manual', true)
  const open = async (mode: 'create' | 'resume') =>
    take(await p.openDurable('persistent', 'Match', { store, mode, seed: 71 }))
  let r = await open('create')
  try {
    const a = take(await r.join('left', 'Ada')),
      b = take(await r.join('right', 'Bo'))
    const row = {
      participantId: a.scope.participantId,
      actions: [command(a, 1, 'move', 1), command(a, 2, 'fireAda')],
    }
    const other = { participantId: b.scope.participantId, actions: [] }
    assert.equal(take(await r.decide({ number: 1, after: 0, rows: [row] })).status, 'waiting')
    assert.equal(take(await r.decide({ number: 1, after: 0, rows: [row, other] }, 1)).steps, 1)
    take(await r.close())
    r = await open('resume')
    assert.equal(take(await r.resume(1)).steps, 12)
    const client = replica('Ada')
    take(client.accept(take(await r.poll('left', 'Ada')).packet))
    assert.deepEqual(
      [
        client.read(ref('Walker', 'x')),
        client.read(ref('Ada', 'energy')),
        client.read(ref('Bo', 'health')),
      ],
      [12, 4, 4],
    )
    const neutral = { number: 2, after: 12, rows: [{ ...row, actions: [] }, other] }
    assert.equal(take(await r.decide(neutral, 0)).status, 'budget')
    take(await r.close())
    r = await open('resume')
    assert.equal(take(await r.decide(neutral)).steps, 12)
    assert.equal(take(await r.resume(2)).steps, 24)
    assert.equal(take(await r.inspect()).outbox.length, 1)
  } finally {
    take(await r.close())
  }
})

test('H3-D · inconsistent ledger, stamp, policy and snapshot cannot claim a new term', async () => {
  const store = memoryStore(),
    p = durablePlan()
  const r = take(await p.openDurable('persistent', 'Shop', { store, mode: 'create' }))
  const a = take(await r.join('customer', 'Ada'))
  take(await r.exchange('customer', command(a, 1, 'buy', 2)))
  take(await r.close())
  const entry = take(await store.read('hosting/rooms/Shop'))!
  for (const change of ['owner', 'ledger', 'order', 'version', 'inbox', 'snapshot', 'policy']) {
    const saved = JSON.parse(entry.text)
    if (change === 'owner') saved.ownerTerm += 500
    if (change === 'ledger') saved.state.participants[0].accepted++
    if (change === 'order') saved.state.reservations[0].receivedOrder++
    if (change === 'version') saved.version = 2
    if (change === 'inbox') saved.state.reservations = []
    if (change === 'snapshot') saved.state.world.mode = 'prediction'
    if (change === 'policy') saved.contract.room.commands.history = 1
    const fake: SaveStore = {
      read: () => ({ ok: true, value: { ...entry, text: JSON.stringify(saved) } }),
      write: () => assert.fail(),
    }
    expectFailure(await p.openDurable('persistent', 'Shop', { mode: 'resume', store: fake }))
  }
  const resumed = take(await p.openDurable('persistent', 'Shop', { mode: 'resume', store }))
  take(await resumed.close())
})

test('H3-D · default virtual timestamps stay in the original coordinate system after a restart', async () => {
  const plan = durablePlan('virtual'),
    store = memoryStore()
  const first = take(await plan.openDurable('persistent', 'Default', { mode: 'create', store }))
  take(await first.sample({ source: 'virtual', seq: 1, atUs: 100000 }))
  take(await first.close())
  const restored = take(await plan.openDurable('persistent', 'Default', { mode: 'resume', store }))
  try {
    const report = take(await restored.sample({ source: 'virtual', seq: 2, atUs: 108333 }))
    assert.deepEqual([report.steps, report.elapsedUs, report.positionUs], [13, 108333, 108333])
  } finally {
    take(await restored.close())
  }
})
test('H3-D · reject reordered or missing original decisions before taking ownership', async () => {
  for (const change of ['swap', 'missing', 'omit', 'duplicate']) {
    const plan = durablePlan('manual', change !== 'swap'),
      store = memoryStore()
    const room = take(await plan.openDurable('persistent', 'Broken', { mode: 'create', store }))
    if (change === 'swap') {
      const a = take(await room.join('customer', 'Ada'))
      for (const seq of [1, 2]) take(await room.exchange('customer', command(a, seq, 'buy', 1)))
    } else {
      const a = take(await room.join('left', 'Ada')),
        b = take(await room.join('right', 'Bo'))
      take(
        await room.decide(
          {
            number: 1,
            after: 0,
            rows: [
              { participantId: a.scope.participantId, actions: [command(a, 1, 'move', 1)] },
              { participantId: b.scope.participantId, actions: [] },
            ],
          },
          change === 'missing' ? 1 : 0,
        ),
      )
    }
    take(await room.close())
    const entry = take(await store.read('hosting/rooms/Broken'))!
    const saved = JSON.parse(entry.text)
    if (change === 'swap') {
      const [a, b] = saved.state.participants[0].entries
      ;[a.order, b.order] = [b.order, a.order]
    } else if (change === 'missing') delete saved.state.decision
    else {
      const list = saved.state.decision.rows[0].actions
      if (change === 'omit') list.pop()
      else list.push(list[0])
    }
    let writes = 0
    const bad: SaveStore = {
      read: () => ({ ok: true, value: { ...entry, text: JSON.stringify(saved) } }),
      write: () => {
        writes++
        return err(issue('save.write'))
      },
    }
    expectFailure(
      await plan.openDurable('persistent', 'Broken', { mode: 'resume', store: bad }),
      'hosting.incompatible',
    )
    assert.equal(writes, 0)
  }
})
