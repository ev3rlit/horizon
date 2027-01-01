import { test } from 'node:test'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import * as observation from 'everlight-engine/observation'
import * as radiance from '@everlight/rendering/radiance'

const source = () =>
  radiance.hierarchy(35, (i) => ({ position: [i, 0, 0], area: 2, luminance: i % 2 ? 10 : 0 }))
function bind(scope: string, entry: unknown, revision = 1, hold = false) {
  const grant = observation.authorize({
    id: scope,
    scope,
    generation: 2,
    fields: ['windows'],
    span: [0, 100],
  })
  const pin = observation.pin(
    {
      source: scope === 'original' ? 'live' : 'fork',
      scope,
      generation: 2,
      at: revision,
      revision,
      latest: revision + (hold ? 1 : 0),
      committedThrough: revision,
      values: { windows: entry },
    },
    grant,
  )
  assert(pin.ok)
  return { read: pin.value, revoke: grant.revoke }
}

test('R01: automatic routes use only comparable measurements and price transition amortization', () => {
  const t = source()
  const run = (costs: radiance.HierarchyCosts) => t.query({ mode: 'auto', costs })
  const profile = 'native',
    tree = { profile, cpuMs: 2, gpuMs: 0, setupMs: 7 },
    full = { profile, cpuMs: 5, gpuMs: 0, setupMs: 1 }
  assert.equal(run({ profile, tree, full }).mode, 'tree')
  assert.equal(run({ profile, tree, full, previous: 'full', remaining: 2 }).mode, 'full')
  assert.equal(run({ profile, tree, full, previous: 'full', remaining: 3 }).mode, 'tree')
  assert.equal(
    run({ profile, tree: { ...tree, profile: 'old' }, full, previous: 'full', remaining: 3 }).mode,
    'full',
  )
  assert.equal(run({ profile, tree, previous: 'full' }).mode, 'full')
  assert.equal(run({ profile, tree: full, full: tree }).mode, 'full')
  assert.deepEqual(run({ profile, tree: full, full: tree }).value, t.query().value)
  assert.throws(() => run({ profile, tree: { ...tree, cpuMs: NaN } }))
  const constrained = t.query({
    mode: 'auto',
    maxVisits: 1,
    costs: { profile, tree: full, full: tree, previous: 'full' },
  })
  assert.equal(constrained.status, 'ready')
  assert.equal(constrained.mode, 'tree')
})

test('T09 / R01: two pinned worlds share immutable warmed data and survive independent off, release and eviction', async () => {
  const live = source()
  const page = await live.pack()
  const pages = radiance.hierarchyCache(page.entry.bytes * 2)
  const original = bind('original', page.entry),
    fork = bind('fork', page.entry, 8)
  const [a, b] = await Promise.all(
    [original, fork].map((scope) => pages.open(scope.read, 'windows', async () => page.data)),
  )
  assert.deepEqual(a.query().value, b.query().value)
  assert.equal(b.query().revision, 8)
  assert.equal(pages.stats().pinned, 2)
  assert.equal(pages.stats().bytes, page.data.length)
  assert.equal(pages.stats().misses, 1)
  page.data.fill(0)
  assert.deepEqual(a.query().value, live.query().value)
  fork.revoke()
  assert.throws(() => b.query())
  b.release()
  b.release()
  live.update(Array.from({ length: live.count }, (_, index) => ({ index, luminance: 0 })))
  const dark = await live.pack(),
    off = bind('fork', dark.entry, 9)
  const b2 = await pages.open(off.read, 'windows', async () => dark.data)
  assert.equal(b2.query().active, 0)
  assert.equal(a.query().active, 17)
  live.update([{ index: 0, luminance: 100 }])
  const relit = await live.pack(),
    next = bind('fork', relit.entry, 10)
  await assert.rejects(pages.open(next.read, 'windows', async () => relit.data))
  b2.release()
  const c = await pages.open(next.read, 'windows', async () => relit.data)
  assert.equal(c.query().active, 1)
  assert.equal(pages.stats().evictions, 1)
  assert.equal(a.query().active, 17)
  assert.throws(() =>
    a.query({
      visibility: () => {
        original.revoke()
        return 1
      },
    }),
  )
  assert(!a.valid())
  a.release()
  c.release()
  assert.equal(pages.stats().pinned, 0)
})

test('R01: a cold reload rejects corruption, stale authority, changed dimensions and forged legacy formats', async () => {
  const tree = source(),
    page = await tree.pack()
  const pages = radiance.hierarchyCache(page.entry.bytes)
  const { read } = bind('original', page.entry)
  const broken = page.data.slice()
  broken[broken.length - 4] ^= 1
  await assert.rejects(pages.open(read, 'windows', async () => broken))
  assert.equal(pages.stats().bytes, 0)
  await assert.rejects(pages.open(read, 'hidden', async () => page.data))
  await assert.rejects(
    pages.open(bind('original', page.entry, 1, true).read, 'windows', async () => page.data),
  )
  await assert.rejects(
    pages.open(bind('original', { ...page.entry, format: 'v0' }).read, 'windows', async () => page.data),
  )
  await assert.rejects(
    pages.open(bind('original', { ...page.entry, count: 20 }).read, 'windows', async () => page.data),
  )
  const expiring = bind('original', page.entry, 3)
  await assert.rejects(
    pages.open(expiring.read, 'windows', async () => {
      expiring.revoke()
      return page.data
    }),
  )
  const restored = await pages.open(read, 'windows', async () => page.data)
  assert.deepEqual(restored.query().value, tree.query().value)
  assert.equal(pages.stats().pinned, 1)
  restored.release()
  assert.throws(() => restored.query())
})

test('R01: expired requests do not publish or rebuild. A bad page can be reconstructed from the same committed source.', async () => {
  const tree = source(),
    page = await tree.pack(),
    pages = radiance.hierarchyCache(page.entry.bytes)
  const expiring = bind('original', page.entry)
  let attempts = 0
  const pending = pages.open(expiring.read, 'windows', async () => {
    attempts++
    return page.data
  })
  expiring.revoke()
  await assert.rejects(pending)
  assert.equal(attempts, 0)
  const { read } = bind('original', page.entry)
  const invalid = new Uint8Array(page.entry.bytes)
  await assert.rejects(
    pages.open(
      read,
      'windows',
      async () => invalid,
      async () => invalid,
    ),
  )
  assert.equal(pages.stats().bytes, 0)
  const fallback = await pages.open(
    read,
    'windows',
    async () => invalid,
    async () => (await source().pack()).data,
  )
  assert.deepEqual(fallback.query().value, tree.query().value)
  assert.equal(pages.stats().rebuilds, 2)
  fallback.release()
})

test('R01: restart from an on-disk payload, then compare revisit, a forked lease and an independent second copy three times', async (t) => {
  const h = radiance.hierarchy(100000, (i) => ({ position: [i, 0, 0], luminance: i % 16, area: 1 }))
  const packed = await h.pack(),
    bytes = packed.entry.bytes
  const dir = await mkdtemp(join(tmpdir(), 'everlight-radiance-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'street.f64le')
  await writeFile(file, packed.data)
  const trials = []
  for (let i = 0; i < 3; i++) {
    const shared = radiance.hierarchyCache(bytes),
      copy = radiance.hierarchyCache(bytes)
    const original = bind('original', packed.entry),
      fork = bind('fork', packed.entry, 5)
    const get = async (pool: typeof shared, world: typeof original) => {
      const start = performance.now()
      const data = await pool.open(world.read, 'windows', () => readFile(file))
      const value = data.query({ direction: [0, 0, 1] })
      const ms = performance.now() - start
      assert.deepEqual(value.value, h.query({ direction: [0, 0, 1] }).value)
      data.release()
      return ms
    }
    const cold = await get(shared, original),
      revisit = await get(shared, original)
    const sharedFork = await get(shared, fork),
      copyFork = await get(copy, fork)
    assert.equal(shared.stats().bytes, bytes)
    assert.equal(copy.stats().bytes + shared.stats().bytes, 2 * bytes)
    assert.equal(shared.stats().hits, 2)
    original.revoke()
    fork.revoke()
    trials.push({ cold, revisit, sharedFork, copyFork })
  }
  t.diagnostic(
    JSON.stringify({
      diskBytes: bytes,
      independentBytes: 2 * bytes,
      sharedBytes: bytes,
      openAndQueryMs: trials,
    }),
  )
})
