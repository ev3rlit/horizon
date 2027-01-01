/** Cold/warm and eviction experiment with immutable pinned observations. */
import { strict as assert } from 'node:assert'
import { setImmediate } from 'node:timers/promises'
import * as observation from 'everlight-engine/observation'
import { bandHierarchy, bandHierarchyCache } from '@everlight/rendering/radiance'
import { bytes, context, time } from './measure'

const trial = Number(process.argv[2])
const count = 131072,
  identity = { unit: 'W/(m^2*sr)', band: 'visible.500-600nm.v1' } as const
const info = context(trial, { identity, count, capacityPages: 1 })
const tree = bandHierarchy(
  count,
  (i) => ({ position: [i, 0, 0], area: 1, radiance: 1 + (i % 7) }),
  identity,
)
const pack = async () => {
  const start = performance.now()
  const result = await tree.pack()
  return { ...result, ms: performance.now() - start }
}
const bright = await pack()
tree.update([{ index: 0, radiance: 0 }])
const dim = await pack()
assert.equal(bright.entry.bytes, dim.entry.bytes)
assert.notEqual(bright.entry.digest, dim.entry.digest)
const cache = bandHierarchyCache(bright.entry.bytes, identity)
const collect = async () => {
  assert(global.gc)
  await setImmediate()
  global.gc()
  await setImmediate()
  global.gc()
  return bytes()
}
const before = await collect()
const revoked: Array<Awaited<ReturnType<typeof cache.open>>> = []
async function visit(which: number, revision: number) {
  const { data, entry } = which ? dim : bright
  const scope = revision % 2 ? 'a' : 'b'
  const grant = observation.authorize({
    id: 'reader',
    scope,
    generation: 2,
    fields: ['page'],
    span: [0, 200],
  })
  const pin = observation.pin(
    {
      scope,
      generation: 2,
      source: 'live',
      at: revision,
      revision,
      committedThrough: revision,
      values: { page: entry },
    },
    grant,
  )
  assert(pin.ok)
  let loads = 0
  const start = performance.now()
  const page = await cache.open(pin.value, 'page', async () => {
    loads++
    return data
  })
  const openMs = performance.now() - start
  const answer = time(() => page.query({ direction: [0, 0, 1] }))
  assert.equal(answer.value.revision, revision)
  assert.equal(answer.value.active, count - which)
  assert.equal(answer.value.status, 'ready')
  grant.revoke()
  assert(!page.valid())
  assert.throws(() => page.query())
  page.release()
  pin.value.release()
  revoked.push(page)
  return {
    which,
    revision,
    loads,
    openMs,
    queryMs: answer.ms,
    stats: cache.stats(),
    value: answer.value.value,
  }
}
const rows = [],
  samples = []
for (let i = 0; i < 24; i++) {
  const which = (i + trial - 1) % 2
  rows.push(await visit(which, i * 2 + 1), await visit(which, i * 2 + 2))
  if (i === 0 || i % 4 === 3) samples.push({ step: i + 1, usage: await collect() })
}
const stats = cache.stats()
assert.equal(stats.hits, 24)
assert.equal(stats.misses, 24)
assert.equal(stats.pinned, 0)
assert.equal(stats.evictions, 23)
assert.equal(stats.peak, bright.data.byteLength)
for (const [i, r] of rows.entries()) {
  assert.equal(r.loads, 1 - (i % 2))
  assert.equal(r.value + r.which, rows[0].value + rows[0].which)
}
revoked.length = 0
const cleared = await collect()
console.log(
  JSON.stringify({
    ...info,
    packMs: [bright.ms, dim.ms],
    entryBytes: bright.entry.bytes,
    rows,
    stats,
    before,
    samples,
    cleared,
  }),
)
