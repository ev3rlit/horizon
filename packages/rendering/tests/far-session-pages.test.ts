import assert from 'node:assert/strict'
import { test } from 'node:test'
import { farLimits, farPageDigest, pageStore } from '../src/far/session/pages'
import type { Page } from '../src/far/session/types'
import { codeOf } from './host-kit'
const source = { key: 'stand', revision: 1, manifest: 'a' }
const bytes = new Uint8Array([1, 3, 5, 7])
const make = async (address: string): Promise<Page> => ({
  source,
  part: 'mesh',
  address,
  bake: 'mesh.1',
  digest: await farPageDigest(bytes),
  bytes: 4,
  decodedBytes: 4,
})
const need = (page: Page) => ({ page, rank: 1, users: ['cam'] })
test('one coalesced read with bounded staging and no partial publication, pinned LRU survives', async () => {
  const chunks: number[] = []
  const store = pageStore(
    { ...farLimits, cacheBytes: 4, uploadBytes: 2 },
    { stage: (_p, o, data) => chunks.push(o, ...data) },
  )
  store.add({ source, roots: [], read: async () => bytes })
  const a = await make('a'),
    b = await make('b')
  store.schedule([need(a), need(a)])
  await store.flush()
  assert.equal(store.lookup(a), undefined)
  store.begin()
  assert.equal(store.lookup(a), undefined)
  store.begin()
  assert.deepEqual(chunks, [0, 1, 3, 2, 5, 7])
  assert.equal(store.stats().readCount, 1)
  const token = store.pin([a])
  token.adopt(1)
  store.schedule([need(b)])
  assert.equal(store.stats().readCount, 1)
  token.release()
  store.schedule([need(b)])
  assert.equal(store.lookup(a), undefined)
  await store.flush()
  store.begin()
  store.begin()
  assert.deepEqual(store.lookup(b), bytes)
  store.close()
  assert.equal(store.stats().cacheBytes, 0)
})
test('stale asynchronous completions, mismatches and single byte overruns cannot publish', async () => {
  let finish!: (data: Uint8Array) => void
  const store = pageStore({ ...farLimits, hostBytes: 8 }, {})
  const a = await make('a')
  store.add({
    source,
    roots: [],
    read: () =>
      new Promise((res) => {
        finish = res
      }),
  })
  assert.throws(
    () => store.schedule([need({ ...a, decodedBytes: 5 })]),
    codeOf('render.executionBudget'),
  )
  assert.equal(store.stats().activeReads, 0)
  store.schedule([need(a)])
  await Promise.resolve()
  const changed = { ...source, revision: 2 }
  store.add({ source: changed, roots: [], read: async () => bytes }, true)
  finish(bytes)
  await store.flush()
  assert.equal(store.stats().stale, 1)
  store.schedule([need({ ...a, source: changed, digest: '0'.repeat(64) })])
  await store.flush()
  store.begin()
  assert.equal(store.stats().failed, 1)
  assert.equal(store.stats().lastError?.code, 'render.farPage')
  assert.equal(store.stats().flightBytes + store.stats().cacheBytes + store.stats().hostBytes, 0)
})
test('invalid replacement or release callback cannot break an admitted root or strand accounting', async () => {
  const a = await make('root')
  const store = pageStore(
    { ...farLimits, hostBytes: 8 },
    {
      release() {
        throw Error('external disposal')
      },
    },
  )
  store.add({ source, roots: [a], read: async () => bytes })
  store.schedule([])
  await store.flush()
  store.begin()
  const next = { ...source, revision: 2 }
  assert.throws(
    () =>
      store.add(
        { source: next, roots: [{ ...a, source: next, bytes: 5 }], read: async () => bytes },
        true,
      ),
    codeOf('render.executionBudget'),
  )
  assert.equal(store.lookup(a), bytes)
  store.close()
  assert.equal(store.stats().failed, 1)
  assert.equal(store.stats().hostBytes, 0)
})
