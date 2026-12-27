import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { boxMesh } from '../src/scene/meshes'
import type { Mesh } from '../src/scene/types'
import { createPageCache } from '../src/virtual/residency'
import type { GeometryPage, GeometrySource } from '../src/virtual/types'

const page = (id: string, ...children: string[]): GeometryPage => ({
  id,
  children,
  center: [0, 0, 0],
  radius: 1,
  error: children.length ? 1 : 0,
  bytes: 100,
  hash: 0,
  triangles: 12,
})
const pages = [
  [page('a', 'a1', 'a2'), page('a1', 'a11', 'a12'), page('a2'), page('a11'), page('a12')],
  [page('b', 'b1'), page('b1')],
  [page('c', 'c1'), page('c1')],
]
const mesh = (id: string) => boxMesh(id, 1)
function source(load: GeometrySource['load']): GeometrySource {
  return {
    roots: pages.map(([root]) => mesh(root.id)),
    meshes: pages.map((list) => ({ id: list[0].id, root: list[0].id, pages: list })),
    load,
  }
}
function stream(bytes: number, concurrency = 2) {
  const reads: { id: string; signal: AbortSignal; finish: (value?: Mesh) => void; fail: () => void }[] =
    []
  const assets = source(
    ({ id }, signal) =>
      new Promise((resolve, reject) => {
        reads.push({
          id,
          signal,
          finish: (value = mesh(id)) => resolve(value),
          fail: () => reject(new Error('offline')),
        })
      }),
  )
  const cache = createPageCache(assets, { bytes, concurrency })
  const update = (...ids: string[]) => cache.update(new Map(ids.map((id, i) => [id, ids.length - i])))
  const used = () => {
    const { residentBytes, stagedBytes, pendingBytes } = cache.stats()
    return residentBytes + stagedBytes + pendingBytes
  }
  return { cache, reads, update, used }
}

test('roots are pinned, a group that cannot fit is never partially requested', () => {
  assert.throws(() => stream(299), /roots/)
  assert.throws(() => stream(500, 0), /concurrency/)
  const { cache, reads, update, used } = stream(499)
  const roots = cache.resident()
  for (let i = 0; i < 20; i++) update('a', 'a1')
  assert.equal(reads.length, 0)
  assert.equal(cache.stats().blocked, 2)
  assert.equal(cache.resident(), roots)
  assert.equal(used(), 300)
  cache.clear()
  assert.equal(cache.resident(), roots)
})

test('deep demand promotes all ancestors before refinement and publishes only entire groups', async () => {
  const { cache, reads, update, used } = stream(700)
  const roots = cache.resident()
  update('a1', 'b', 'a')
  assert.deepEqual(
    reads.map((r) => r.id),
    ['a1', 'a2'],
  )
  assert.equal(cache.stats().blocked, 1)
  reads[1].finish()
  await setImmediate()
  update('a1', 'b', 'a')
  assert.equal(cache.resident(), roots)
  assert.equal(cache.get('a2'), undefined)
  assert.equal(cache.stats().stagedBytes, 100)
  assert.equal(used(), 500)
  assert.equal(reads.length, 2)
  reads[0].finish()
  await setImmediate()
  assert.equal(cache.get('a2')?.id, 'a2')
  assert.deepEqual(
    reads.map((r) => r.id),
    ['a1', 'a2', 'a11', 'a12'],
  )
  assert.equal(used(), 700)
  reads[2].finish()
  reads[3].finish()
  await setImmediate()
  const complete = cache.resident()
  for (let i = 0; i < 20; i++) update('a1', 'b', 'a')
  assert.equal(complete.length, 7)
  assert.equal(cache.resident(), complete)
  assert.equal(cache.stats().requests, 4)
  assert.equal(cache.stats().receivedBytes, 400)
  update('b', 'a')
  assert.equal(cache.get('a11'), undefined)
  assert.equal(cache.get('a12'), undefined)
  assert.ok(cache.get('a1'))
  assert.equal(cache.stats().evictions, 2)
  assert.equal(reads[4].id, 'b1')
})

test('unused complete groups stay warm until evicted in least recently used order', async () => {
  const { cache, reads, update } = stream(600)
  update('a', 'b')
  reads[0].finish()
  reads[1].finish()
  await setImmediate()
  reads[2].finish()
  await setImmediate()
  const warm = cache.resident()
  update()
  update('a')
  assert.equal(cache.resident(), warm)
  update('c')
  assert.ok(cache.get('a2'))
  assert.equal(cache.get('b1'), undefined)
  assert.equal(cache.stats().evictions, 1)
  assert.equal(reads[3].id, 'c1')
})

test('cancelled reads occupy concurrency and byte reservations until physical completion', async () => {
  const { cache, reads, update, used } = stream(500, 3)
  update('a')
  update('c', 'b')
  assert.ok(reads.every((read) => read.signal.aborted))
  assert.equal(reads.length, 2)
  assert.equal(cache.stats().cancelled, 2)
  assert.equal(used(), 500)
  reads[0].finish()
  await setImmediate()
  assert.equal(reads[2].id, 'c1')
  assert.equal(used(), 500)
  assert.equal(cache.stats().stagedBytes, 0)
  reads[1].fail()
  await setImmediate()
  assert.equal(reads[3].id, 'b1')
  assert.equal(cache.stats().failed, 0)
  assert.equal(used(), 500)
})

test('flush drops staged data, ignores stale completions and permits a fresh request for the same page', async () => {
  const { cache, reads, update, used } = stream(500, 1)
  update('a')
  assert.equal(reads.length, 1)
  reads[0].finish()
  await setImmediate()
  assert.equal(cache.stats().stagedBytes, 100)
  cache.clear()
  assert.equal(cache.stats().stagedBytes, 0)
  assert.ok(reads[1].signal.aborted)
  update('a')
  assert.equal(reads.length, 2)
  reads[1].finish()
  await setImmediate()
  assert.equal(reads[2].id, 'a1')
  assert.equal(used(), 400)
  cache.dispose()
  assert.ok(reads[2].signal.aborted)
  reads[2].finish()
  await setImmediate()
  update('b')
  assert.equal(used(), 0)
  assert.equal(cache.resident().length, 0)
  assert.equal(reads.length, 3)
})

test('failed and mismatched payloads back off without losing the working sibling', async () => {
  const { cache, reads, update } = stream(500)
  update('a')
  reads[0].finish()
  reads[1].fail()
  await setImmediate()
  assert.equal(cache.stats().failed, 1)
  update('a')
  assert.equal(reads.length, 2)
  update('a')
  assert.equal(reads[2].id, 'a2')
  reads[2].finish(mesh('wrong'))
  await setImmediate()
  assert.equal(cache.stats().failed, 2)
  for (let i = 0; i < 3; i++) update('a')
  assert.ok(cache.get('a'))
  assert.equal(cache.get('a1'), undefined)
  assert.equal(reads.length, 3)
  update('a')
  reads[3].finish()
  await setImmediate()
  assert.ok(cache.get('a1'))
  assert.equal(cache.stats().stagedBytes, 0)
  assert.equal(cache.stats().residentBytes, 500)
  assert.equal(cache.stats().receivedBytes, 200)
})

test('a smaller active budget evicts immediately but still accounts for aborted transfers', async () => {
  const { cache, reads, update, used } = stream(700, 4)
  update('a', 'a1')
  reads[0].finish()
  reads[1].finish()
  await setImmediate()
  assert.equal(used(), 700)
  const demand = new Map([['b', 1]])
  assert.throws(() => cache.update(demand, 299), /roots/)
  assert.throws(() => cache.update(demand, 701), /budget/)
  assert.throws(() => cache.update(demand, 500.5), /budget/)
  assert.equal(cache.stats().budgetBytes, 700)
  cache.update(demand, 400)
  assert.equal(cache.stats().budgetBytes, 400)
  assert.equal(cache.stats().residentBytes, 300)
  assert.equal(cache.stats().cancelled, 2)
  assert.equal(reads.length, 4)
  reads[2].finish()
  await setImmediate()
  assert.equal(used(), 400)
  assert.equal(reads.length, 4)
  reads[3].finish()
  await setImmediate()
  assert.equal(used(), 400)
  assert.equal(reads[4].id, 'b1')
  update('b', 'a')
  assert.equal(cache.stats().budgetBytes, 700)
  assert.equal(used(), 600)
})

test('small rank reversals do not churn a tight budget while moving between two patches', async () => {
  const { cache, reads } = stream(400)
  const tick = (b: number, c: number) =>
    cache.update(
      new Map([
        ['b', b],
        ['c', c],
      ]),
    )
  tick(11, 10)
  reads[0].finish()
  await setImmediate()
  for (let i = 0; i < 40; i++) tick(10 + (i % 2), 11 - (i % 2))
  assert.equal(cache.stats().requests, 1)
  assert.equal(cache.stats().evictions, 0)
  tick(10, 12)
  assert.equal(cache.stats().evictions, 1)
  assert.equal(reads[1].id, 'c1')
  reads[1].finish()
  await setImmediate()
  assert.ok(cache.get('c1'))
})
