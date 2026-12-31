// Existing public cache and budget, plus an independent proposed guard for the new payload.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as lighting from '@everlight/rendering/lighting'

function start() {
  const pool = lighting.cache({ capacity: 16, revision: 'initial', maxAgeMs: 500 })
  for (const view of ['left', 'right']) pool.demand(view, ['wall'], 0)
  assert.equal(pool.stats().demanded, 1)
  const ticket = pool.request('wall')
  assert(ticket)
  return { pool, ticket }
}
function bundle(t) {
  return {
    ticket: t,
    epoch: 7,
    authority: true,
    fence: true,
    parts: Array.from({ length: 10 }, (_, index) => ({ index, ticket: t })),
    sh: new Float32Array(27),
    distance: new Float32Array(96 * 2),
    counts: new Uint8Array(96).fill(16),
  }
}
function ready(b, t, epoch, reflection = true) {
  const n = reflection ? 10 : 7
  return (
    b.ticket === t &&
    b.epoch === epoch &&
    b.authority &&
    b.fence &&
    Number.isInteger(t.slot) &&
    t.slot >= 0 &&
    t.slot < 16 &&
    [0, 1].includes(t.readBank) &&
    t.writeBank === 1 - t.readBank &&
    b.parts.length === n &&
    b.parts.every((p, i) => p.index === i && p.ticket === t) &&
    b.sh.length === 27 &&
    b.sh.every(Number.isFinite) &&
    b.distance.length === 192 &&
    b.distance.every((x) => x >= 0 && Number.isFinite(x)) &&
    b.counts.length === 96 &&
    b.counts.every((x) => x === 16)
  )
}
const faces = (pool, t, n = 6) => {
  for (let i = 0; i < n; i++) assert(pool.face(t, i))
}

test('P4: proof is stricter than six cache bits. Revalidate before both complete and commit', () => {
  const { ticket: t } = start()
  const valid = bundle(t)
  assert(ready(valid, t, 7))
  const lean = { ...valid, parts: valid.parts.slice(0, 7) }
  assert(ready(lean, t, 7, false))
  assert(!ready(lean, t, 7))
  for (const mutate of [
    (b) => b.parts.pop(),
    (b) => b.parts.splice(5, 1),
    (b) => (b.parts[4].index = 3),
    (b) => (b.parts[7].ticket = { ...t }),
    (b) => b.epoch++,
    (b) => (b.fence = false),
    (b) => (b.authority = false),
    (b) => (b.counts[8] = 15),
    (b) => (b.sh[0] = NaN),
    (b) => (b.distance[0] = -1),
  ]) {
    const b = bundle(t)
    mutate(b)
    assert(!ready(b, t, 7))
  }
  for (const change of [{ slot: -1 }, { slot: 16 }, { writeBank: t.readBank }]) {
    const invalid = { ...t, ...change }
    assert(!ready(bundle(invalid), invalid, 7))
  }
  const { pool, ticket } = start()
  faces(pool, ticket)
  assert(pool.complete(ticket, bundle(ticket)))
  const cancelled = pool.cancel(ticket) // e.g. read invalidated between fence and next boundary
  assert(cancelled)
  assert.deepEqual(pool.commit(3), [])
})

test('P4: atomic bank, two views, rollback and stale completion after ABA', () => {
  const { pool, ticket: t } = start()
  const release = pool.pin(t)
  assert(release)
  faces(pool, t)
  const payload = bundle(t)
  assert(ready(payload, t, 7))
  assert(pool.complete(t, payload))
  assert(!pool.complete(t, payload))
  assert.deepEqual(pool.commit(1), [])
  assert.equal(pool.lookup('wall'), undefined)
  release()
  assert(ready(payload, t, 7))
  assert.deepEqual(pool.commit(2), [t])
  pool.release('right')
  assert.equal(pool.lookup('wall'), payload)
  pool.invalidate(['wall'], 3, 'edit')
  assert.equal(pool.lookup('wall'), undefined)
  const late = pool.request('wall')
  assert(late)
  faces(pool, late)
  pool.invalidate(['wall'], 4, 'initial')
  assert(!pool.complete(late, bundle(late)))
  assert.deepEqual(pool.commit(5), [])
  assert.equal(pool.lookup('wall'), payload)
  pool.release('left')
  assert.equal(pool.lookup('wall'), undefined)
})
test('P4: missing last face, duplicate, cancellation, eviction or device loss cannot publish', () => {
  for (const failure of ['short', 'duplicate', 'cancel', 'release', 'loss']) {
    const { pool, ticket: t } = start()
    faces(pool, t, 5)
    if (failure === 'duplicate') assert(!pool.face(t, 1))
    if (failure === 'cancel') assert(pool.cancel(t))
    if (failure === 'release') {
      pool.release('left')
      pool.release('right')
    }
    if (failure === 'loss') {
      pool.lose(2)
      assert.notEqual(pool.request('wall').device, t.device)
    }
    if (failure !== 'short') assert(!pool.face(t, 5))
    assert(!pool.complete(t, bundle(t)))
    assert.deepEqual(pool.commit(3), [])
    assert.equal(pool.lookup('wall'), undefined)
  }
})
test('P4: light changes keep distance. Swept occluders include previously clear paths', () => {
  const cells = ['wall', 'bridge', 'hidden']
  const apply = (edit) => lighting.impact(cells, [edit], { wall: ['bridge'], bridge: ['wall'] })
  assert.deepEqual(apply({ kind: 'view' }).reflection, [])
  const sun = apply({ kind: 'light' })
  assert.deepEqual(sun.light, cells)
  assert.deepEqual(sun.distance, [])
  const lamp = apply({ kind: 'emission', reusable: false, cells: ['wall'] })
  assert.deepEqual(lamp.reflection, ['wall', 'bridge'])
  assert.deepEqual(lamp.distance, [])
  assert.deepEqual(apply({ kind: 'emission', reusable: true }).response, [])
  for (const kind of ['coverage', 'geometry', 'unknown'])
    assert.deepEqual(apply({ kind }).distance, cells)
  const box = (x) => ({ minimum: [x, 0, 0], maximum: [x + 1, 1, 1] })
  assert.deepEqual(
    lighting.intersecting(['0:0:0:0', '0:4:0:0', '0:6:0:0'], 2, {
      before: box(-4),
      after: box(4),
      shadow: box(9),
    }),
    ['0:0:0:0', '0:4:0:0'],
  )
})
test('P5: the latest accepted view is a demand hint, never a new sector', () => {
  const previous = { id: 'left', tick: 10, viewEpoch: 2, surface: 0, accepted: true }
  const hints = (a, b) =>
    a?.accepted &&
    a.id === b.id &&
    a.tick + 1 === b.tick &&
    a.viewEpoch === b.viewEpoch &&
    a.surface === b.surface
  const next = { ...previous, tick: 11 }
  assert(hints(previous, next))
  for (const change of [
    { id: 'right' },
    { accepted: false },
    { viewEpoch: 3 },
    { tick: 8 },
    { surface: 1 },
  ])
    assert(!hints({ ...previous, ...change }, next))
  assert(!hints(undefined, next))
})
test('P5: one budget across views, claims survive swap and late retirement', () => {
  const limit = 128 * 2 ** 20
  const memory = lighting.memoryBudget(limit),
    p = {}
  const a = memory.claim(p, limit - 1),
    b = memory.claim(p, limit - 1),
    c = memory.claim({}, 1)
  assert(a && b && c)
  a()
  assert.equal(memory.claim({}, 1), undefined)
  assert.equal(memory.stats().bytes, limit)
  b()
  c()
  assert.deepEqual(memory.stats(), {
    limitBytes: limit,
    bytes: 0,
    peakBytes: limit,
    rejections: 1,
    allocations: 0,
  })
  const grant = (change) =>
    lighting.allowance({ mainMs: 12, timer: true, pending: 0, jobMs: 0.25, targetMs: 2, ...change })
  assert.equal(grant({}), 8)
  assert.equal(grant({ timer: false }), 1)
  for (const denied of [
    { pending: 2 },
    { mainMs: 14 },
    { mainMs: undefined },
    { jobMs: 0 },
    { mainMs: 13.8 },
  ])
    assert.equal(grant(denied), 0)
  assert.equal(16 * (6 + 1 + 3), 160)
})
