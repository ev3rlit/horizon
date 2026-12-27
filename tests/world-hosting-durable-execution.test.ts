import assert from 'node:assert/strict'
import test from 'node:test'
import { openDurableExecution } from '../packages/engine/src/hosting'
import { memoryStore } from '../packages/engine/src/persistence/store'
import { exercise, available, get } from './world-hosting/h2-execution'

test(
  'H3-D · a restored manual owner finishes only the remaining 11 instants and keeps the first output',
  { skip: !available },
  async () => {
    const { runtime, room } = await exercise()
    const store = memoryStore()
    const work: string[] = []
    const open = async (mode: 'create' | 'resume') =>
      get(
        await openDurableExecution(
          runtime,
          room('Score', false, (key) => work.push(key)),
          { contract: 'score-v1', store, mode, history: 2 },
        ),
      )
    const q = { id: 1, through: 100000 }
    let r = await open('create')
    try {
      const head = get(await r.submit(q, 1))
      assert.deepEqual(head, { id: 1, status: 'pending', tick: 1, at: 8333 })
      get(await r.close())
      r = await open('resume')
      assert.deepEqual(get(await r.submit(q)), head)
      assert.equal(work.length, 1)
      const final = get(await r.resume(1, 11))
      assert.ok(final.status === 'completed')
      assert.equal(final.commits.length, 12)
      assert.deepEqual(get(await r.inspect()).state, { step120: 12, step60: 6, step10: 1 })
      const before = get(await r.inspect()).outbox
      assert.equal(before.length, 12)
      get(await r.close())
      r = await open('resume')
      assert.deepEqual(get(await r.lookup(q)), final)
      assert.deepEqual(get(await r.submit(q)), final)
      assert.deepEqual(get(await r.inspect()).outbox, before)
      assert.equal((await r.submit({ ...q, through: 100001 })).ok, false)
      const received: number[] = []
      assert.equal(
        get(
          await r.flush((o) => {
            received.push(o.at)
          }),
        ),
        12,
      )
      assert.deepEqual(
        received,
        Array.from({ length: 12 }, (_, i) => Math.round(((i + 1) * 1000000) / 120)),
      )
      assert.equal(work.length, 19)
      get(await r.close())
      r = await open('resume')
      assert.equal(get(await r.flush(() => assert.fail())), 0)
      assert.equal(get(await r.submit({ id: 2, through: 108333 })).tick, 13)
    } finally {
      get(await r.close())
    }
  },
)
test(
  'H3-D · a failed instant preserves the preceding published output, never becomes a resumable owner',
  { skip: !available },
  async () => {
    const { runtime, room } = await exercise()
    const store = memoryStore(),
      opts = { store, contract: 'score', history: 1 }
    const r = get(await openDurableExecution(runtime, room('Broken', true), { ...opts, mode: 'create' }))
    try {
      const result = get(await r.submit({ id: 1, through: 100000 }))
      assert.ok(result.status === 'failed')
      assert.equal(result.failedAt, 16667)
      assert.equal(get(await r.inspect()).tick, 1)
      assert.deepEqual(
        get(await r.inspect()).outbox.map((x) => x.at),
        [8333],
      )
      assert.deepEqual(get(await r.resume(1)), result)
    } finally {
      get(await r.close())
    }
    assert.equal(
      (await openDurableExecution(runtime, room('Broken'), { ...opts, mode: 'resume' })).ok,
      false,
    )
  },
)
