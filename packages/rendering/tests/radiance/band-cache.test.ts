import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as observation from 'everlight-engine/observation'
import {
  bandHierarchy,
  bandHierarchyCache,
  hierarchy,
  hierarchyCache,
} from '@everlight/rendering/radiance'

const identity = { unit: 'W/(m^2*sr)', band: '500-600nm.v1', basis: 'normal.v1' } as const
function tree(band: string = identity.band, basis: string = identity.basis) {
  return bandHierarchy(1000, (i) => ({ position: [i, 0, 0], area: 2, radiance: 4 }), {
    ...identity,
    band,
    basis,
  })
}
function pin(page: unknown, scope = 'main', revision = 1, stale = false) {
  const grant = observation.authorize({
    id: 'light',
    scope,
    generation: 2,
    fields: ['page'],
    span: [0, 100],
  })
  const sample = observation.pin(
    {
      scope,
      generation: 2,
      source: 'live',
      at: revision,
      revision,
      committedThrough: revision,
      latest: revision + Number(stale),
      values: { page },
    },
    grant,
  )
  assert(sample.ok)
  return { read: sample.value, revoke: grant.revoke }
}
test('P4 immutable band bytes survive restart, retain directional units and share only matching snapshots', async (t) => {
  const h = tree()
  const pending = h.pack()
  h.update([{ index: 0, radiance: 0 }])
  const { entry, data } = await pending
  const next = await h.pack()
  assert.notEqual(next.entry.digest, entry.digest)
  const dir = await mkdtemp(join(tmpdir(), 'radiance-band-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'world.bin')
  await writeFile(path, data)
  const cache = bandHierarchyCache(entry.bytes, identity)
  const live = pin(entry),
    fork = pin(entry, 'copy', 8)
  let reads = 0
  const load = () => {
    reads++
    return readFile(path)
  }
  const a = await cache.open(live.read, 'page', load),
    b = await cache.open(fork.read, 'page', load)
  assert.equal(reads, 1)
  assert.equal(a.query().value, 4)
  assert.equal(a.query().unit, identity.unit)
  assert.equal(a.query({ direction: [0, 0, 1] }).value, 8000)
  assert.equal(b.query().revision, 8)
  assert.equal(cache.stats().hits, 1)
  fork.revoke()
  assert.throws(() => b.query())
  b.release()
  const fresh = pin(next.entry, 'main', 2)
  await assert.rejects(cache.open(fresh.read, 'page', async () => next.data))
  a.release()
  await assert.rejects(cache.open(fresh.read, 'page', load))
  assert.equal(cache.stats().bytes, 0)
  const c = await cache.open(fresh.read, 'page', load, async () => next.data)
  assert.equal(c.query().active, 999)
  assert.equal(cache.stats().rebuilds, 1)
  assert.equal(cache.stats().evictions, 1)
  c.release()
  assert.equal(cache.stats().pinned, 0)
  t.diagnostic(JSON.stringify(cache.stats()))
})

test('P4 reject photometric payloads, relabelled bands, differing bases and stale authority even when warm', async () => {
  const h = tree()
  const a = await h.pack(),
    b = await tree('600-700nm.v1').pack(),
    c = await tree(identity.band, 'normal.v2').pack()
  const old = await hierarchy(1000, (i) => ({ position: [i, 0, 0], area: 2, luminance: 4 })).pack()
  assert.notEqual(a.entry.digest, b.entry.digest)
  assert.notEqual(a.entry.digest, c.entry.digest)
  const cache = bandHierarchyCache(3 * a.entry.bytes, identity)
  await assert.rejects(hierarchyCache(a.entry.bytes).open(pin(a.entry).read, 'page', async () => a.data))
  await assert.rejects(cache.open(pin(old.entry).read, 'page', async () => old.data))
  for (const p of [b, c]) {
    // The bytes and digest match each other, but not the declared identity.
    await assert.rejects(cache.open(pin({ ...p.entry, ...identity }).read, 'page', async () => p.data))
  }
  assert.equal(cache.stats().bytes, 0)
  const broken = a.data.slice()
  broken[broken.length - 1] ^= 1
  await assert.rejects(cache.open(pin(a.entry).read, 'page', async () => broken))
  const warm = await cache.open(pin(a.entry).read, 'page', async () => a.data)
  warm.release()
  for (const bad of [{ unit: 'cd/m2' }, { band: b.entry.band }, { basis: c.entry.basis }]) {
    await assert.rejects(cache.open(pin({ ...a.entry, ...bad }).read, 'page', async () => a.data))
  }
  await assert.rejects(cache.open(pin(a.entry, 'main', 1, true).read, 'page', async () => a.data))
  const granted = pin(a.entry)
  const access = await cache.open(granted.read, 'page', async () => a.data)
  assert.throws(() =>
    access.query({
      visibility: () => {
        granted.revoke()
        return 1
      },
    }),
  )
  assert(!access.valid())
  access.release()
  assert.equal(cache.stats().pinned, 0)
})

test('P4 sharing a cold load does not tie a live world to the authority of a revoked one', async () => {
  const { data, entry } = await tree().pack()
  for (const inFlight of [false, true]) {
    const cache = bandHierarchyCache(entry.bytes, identity)
    const first = pin(entry),
      second = pin(entry, 'copy', 9)
    let cancelledReads = 0,
      validReads = 0
    const a = cache.open(first.read, 'page', async () => {
      cancelledReads++
      first.revoke()
      return data
    })
    const load = async () => {
      validReads++
      return data
    }
    const b = cache.open(second.read, 'page', load)
    const c = cache.open(second.read, 'page', load)
    if (!inFlight) first.revoke()
    const [, live, shared] = await Promise.all([assert.rejects(a), b, c])
    assert.equal(cancelledReads, inFlight ? 1 : 0)
    assert.equal(validReads, 1)
    assert.equal(live.query().revision, 9)
    assert.equal(shared.query().value, 4)
    assert.equal(cache.stats().bytes, entry.bytes)
    assert.equal(cache.stats().pinned, 2)
    live.release()
    shared.release()
    assert.equal(cache.stats().pinned, 0)
  }
})
