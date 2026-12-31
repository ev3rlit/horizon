import assert from 'node:assert/strict'
import test from 'node:test'
import * as observation from 'everlight-engine/observation'
import { archive, points, statistics, voxel, createResidency } from '@everlight/rendering/representation'
import { boxMesh } from '../src/scene/meshes'

const origin = [0, 0, 0] as const
const ray = { origin: [0.5, 0.5, 0] as const, direction: [0, 0, -1] as const }
function sources(): archive.Asset[] {
  return [
    { kind: 'mesh', value: boxMesh('rock') },
    {
      kind: 'voxel',
      value: voxel.block({
        origin: [0, 0, -2],
        size: [1, 1, 2],
        cellM: 1,
        density: [Math.LN2, Math.LN2],
      }),
    },
    {
      kind: 'points',
      value: points.block({
        origin,
        stepM: 0.002,
        samples: [{ id: 'sensor.1', color: [1, 0, 0], center: [0.5, 0.5, -4], radius: 0.02 }],
      }),
    },
    {
      kind: 'statistics',
      value: statistics.estimate(
        { id: 'grove', basis: 'tree', direction: [0, -1, 0], band: '8m', measure: 'projected' },
        [{ weight: 1, coverage: 0.5 }],
      ),
    },
  ]
}
function projection(values: Record<string, unknown>, revision = 42, scope = 'valley') {
  const grant = observation.authorize({
    id: 'archive',
    scope,
    generation: 1,
    fields: Object.keys(values),
    span: [0, 80],
  })
  const result = observation.pin(
    { source: 'live', scope, generation: 1, revision, at: revision, committedThrough: revision, values },
    grant,
  )
  assert(result.ok)
  return { read: result.value, grant }
}
for (const asset of sources())
  test('R8 | ' + asset.kind + ' alone can be fetched, consumed, evicted and regenerated', async () => {
    const { entry } = await archive.pack(asset)
    const { read, grant } = projection({ tile: entry })
    let prepared = 0
    const store = archive.open(read, async (field, e) => {
      prepared++
      assert.equal(field, 'tile')
      assert.deepEqual(e, entry)
      return (await archive.pack(asset)).data
    })
    const [first, copy] = await Promise.all([store.load('tile'), store.load('tile')])
    assert.equal(prepared, 1)
    assert.deepEqual(copy.value, first.value)
    assert.notEqual(copy.value, first.value)
    first.page.data.fill(0)
    const cached = await store.load('tile')
    assert.deepEqual(cached.page.data, copy.page.data)
    store.evict('tile')
    assert.equal(store.stats().encodedBytes, 0)
    const replay = await store.load('tile')
    assert.equal(prepared, 2)
    assert.deepEqual(replay.value, first.value)
    assert.equal(replay.kind, asset.kind)
    switch (replay.kind) {
      case 'mesh':
        assert.equal(replay.value.id, 'rock')
        assert.equal(replay.value.indices.length, 36)
        break
      case 'voxel':
        assert.ok(Math.abs(voxel.integrate(replay.value, ray).transmission! - 0.25) < 1e-7)
        break
      case 'points':
        assert.equal(points.select(replay.value, ray)?.id, 'sensor.1')
        break
      case 'statistics':
        assert.equal(statistics.read(replay.value).coverage, 0.5)
    }
    const chunks: Uint8Array[] = []
    const owner = createResidency({
      device: 'record',
      bytes: 65536,
      uploadBytes: 65536,
      write: async (c) => {
        chunks.push(c.data.slice(0, c.validBytes))
      },
    })
    const lease = await archive.reserve(owner, replay, grant)
    owner.begin(1)
    owner.advance(lease)
    await owner.flush()
    owner.begin(2)
    assert.equal(owner.publish([lease]), true)
    assert.deepEqual(chunks, [copy.page.data])
    owner.release(lease)
    store.close()
    assert.equal(replay.valid(), false)
    assert.equal(store.stats().encodedBytes, 0)
    await assert.rejects(archive.reserve(owner, replay, grant))
  })

test('R4 | refuse unauthorized or damaged reads and recheck revocation after dispatch', async () => {
  const { entry, data } = await archive.pack(sources()[1])
  const { grant, read } = projection({
    tile: entry,
    wrong: { ...entry, kind: 'points' },
    bad: { ...entry, bytes: 0 },
  })
  let starts = 0
  const store = archive.open(read, async () => {
    starts++
    if (starts === 1) return new Uint8Array(data.length)
    if (starts === 3) grant.revoke()
    return data
  })
  await assert.rejects(store.load('other'))
  await assert.rejects(store.load('bad'))
  assert.equal(starts, 0)
  await assert.rejects(store.load('tile'))
  await assert.rejects(store.load('wrong'))
  await assert.rejects(store.load('tile'))
  await assert.rejects(store.load('tile'))
  assert.equal(starts, 3)
  assert.deepEqual(store.stats(), { flightBytes: 0, pending: 0, encodedBytes: 0, started: 3 })
})

test('R11 | replacing the pinned revision cancels old work and preserves only identical authorized content', async () => {
  const a = await archive.pack(sources()[0]),
    b = await archive.pack(sources()[1]),
    c = await archive.pack(sources()[2])
  const prior = projection({ tile: a.entry, fixed: b.entry })
  const next = projection({ tile: c.entry, fixed: b.entry }, 43)
  let complete!: (v: Uint8Array) => void
  let cancelled = false
  const late = new Promise<Uint8Array>((resolve) => {
    complete = resolve
  })
  const store = archive.open(prior.read, async (field, e, signal) => {
    if (field === 'fixed') return b.data
    if (e.kind === 'points') return c.data
    signal.addEventListener('abort', () => {
      cancelled = true
    })
    return late
  })
  const fixed = await store.load('fixed')
  const old = store.load('tile')
  await Promise.resolve()
  store.replace(next.read)
  assert.equal(cancelled, true)
  assert.equal(fixed.valid(), false)
  assert.equal((await store.load('fixed')).revision, 43)
  assert.equal(store.stats().started, 2)
  assert.equal(store.stats().flightBytes, a.data.length)
  assert.equal((await store.load('tile')).kind, 'points')
  complete(a.data)
  await assert.rejects(old)
  assert.equal((await store.load('tile')).kind, 'points')
  assert.equal(store.stats().started, 3)
  assert.equal(store.stats().pending, 0)
  assert.throws(() => store.replace(prior.read))
  assert.throws(() => store.replace(projection({ tile: a.entry }, 44, 'other').read))
  next.read.release()
  await assert.rejects(store.load('fixed'))
})

test('R8 | byte and concurrent read limits apply before the data provider is called', async () => {
  const { entry, data } = await archive.pack(sources()[0])
  const { read } = projection({ one: entry, two: entry })
  const store = archive.open(read, async () => data, { encodedBytes: data.length, reads: 1 })
  const first = store.load('one')
  await assert.rejects(store.load('two'))
  await first
  await store.load('two')
  assert.equal(store.stats().encodedBytes, data.length)
  await store.load('one')
  assert.equal(store.stats().started, 3)
  const small = archive.open(read, async () => data, { flightBytes: data.length - 1 })
  await assert.rejects(small.load('one'))
  assert.equal(small.stats().started, 0)
})
