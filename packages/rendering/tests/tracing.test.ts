import assert from 'node:assert/strict'
import test from 'node:test'
import { render } from '@everlight/rendering'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import { EngineFault } from '../src/engine'
import { accumulate } from '../src/tracing/film'

const review = tracing.path()
const master = render.define('master', review, render.override(offline.pathSamples({ spp: 256 })))
const live = tracing.interactive(master)
test('one declaration reopens and reorders by dependency without changing the source', () => {
  const raw = render.define('raw', master, render.remove(tracing.spatial.id, 'feature'))
  assert.deepEqual(render.define('edit', raw, tracing.spatial()).features, master.features)
  for (const d of [review, master, live, raw]) assert.deepEqual(render.parse(render.serialize(d)), d)
  assert.deepEqual(
    [live, review, master].map((x) => tracing.readPolicy(x).spp),
    [1, 16, 256],
  )
  assert.deepEqual(tracing.readPolicy(live).steps.slice(-3), [
    'output.guides',
    'output.temporal',
    'output.spatial',
  ])
  assert.equal(tracing.readPolicy(master).frames, undefined)
  assert.throws(() => offline.readPolicy(review))
  assert.throws(() => tracing.readPolicy(offline.pathTrace()))
  assert.throws(() => tracing.readPolicy(render.define('bad', review, tracing.temporal())))
  assert.throws(() =>
    tracing.readPolicy(render.define('bad', review, render.remove('output.guides', 'feature'))),
  )
  assert.throws(() =>
    tracing.readPolicy({ ...review, features: [...review.features, tracing.guides()] }),
  )
})
const device: tracing.Dispatch = async ({ tile, first, count, guides }) => {
  const a = new Float32Array(16 * tile.width * tile.height)
  for (let i = 0; i < a.length; i += 16) {
    if (guides) {
      a[i + 3] = 3
      continue
    }
    for (let k = first; k < first + count; k++) {
      a[i] += 1
      for (let j = 4; j < 7; j++) a[i + j] += k
      a[i + 7] += k * k
    }
  }
  return a
}
test('partial GPU prefixes resume at the same path, storage and counts exclude history', async () => {
  const store = offline.memoryFilmStore(),
    abort = new AbortController()
  const run = (spp: number, work = {}, key = 'a') =>
    accumulate(130, 1, key, tracing.readPolicy(tracing.path(spp)), device, work)
  await assert.rejects(
    run(16, {
      store,
      signal: abort.signal,
      onProgress: ({ count }: { count: number }) => {
        if (count === 16) abort.abort()
      },
    }),
  )
  await assert.rejects(run(256, { store, resume: true }, 'unrelated'))
  const { film } = await run(256, { store, resume: true })
  const fresh = await run(256)
  assert.equal(film.paths, 130 * 256 - 128 * 16)
  assert.deepEqual({ ...film, paths: 0 }, { ...fresh.film, paths: 0 })
  assert.equal(film.direct[0], 127.5)
  assert.equal(film.radiance[0], 128.5)
  assert.ok(Math.abs(film.varianceDirect[0] - 257 / 12) < 0.0001)
  assert.equal(film.depth[129], 3)
  assert.ok(film.counts.every((x) => x === 256))
  const writer = store.open(),
    manifest = writer.manifest()!,
    hash = JSON.parse(manifest).rows[0].hash
  writer.commit(hash, new Uint8Array(1), manifest, () => {})
  writer.close()
  await assert.rejects(run(256, { store, resume: true }))
})
test('refuse invalid ray output, never publish an overflow as a miss', async () => {
  for (const invalid of [NaN, Infinity, 1]) {
    await assert.rejects(
      accumulate(
        1,
        1,
        'k',
        tracing.readPolicy(review),
        async (b) => {
          const a = await device(b)
          if (!b.guides) a[3] = invalid
          return a
        },
        {},
      ),
    )
  }
})

test('stable primary sampling is a removable and serializable live policy', () => {
  const live = tracing.interactive(review)
  const varying = render.define('film.varying', live, render.remove('output.primary', 'feature'))
  assert.equal(tracing.readPolicy(review).stable, false)
  assert.equal(tracing.readPolicy(render.parse(render.serialize(live))).stable, true)
  assert.equal(tracing.readPolicy(varying).stable, false)
  assert.equal(
    tracing.readPolicy(
      render.define('film.override', live, render.override(tracing.primary({ stable: false }))),
    ).stable,
    false,
  )
})

test('a failed centre ray cannot publish a tile even with valid transport', async () => {
  const store = offline.memoryFilmStore()
  let batches = 0
  await assert.rejects(
    accumulate(
      1,
      1,
      'badGuide',
      tracing.readPolicy(review),
      async (b) => {
        const out = await device(b)
        if (b.guides) out[10] = 1
        else batches++
        return out
      },
      { store },
    ),
    (e) => e instanceof EngineFault && e.data.code === 'render.trace.overflow',
  )
  assert.equal(batches, 0)
  const lease = store.open()
  assert.equal(lease.manifest(), undefined)
  lease.close()
})

test('the regular render inspector shows trace dependencies and composable reconstruction, without submitting rays', async () => {
  const { executionGraph } = await import('../src/tracing/execution')
  const { createRecordingDevice } = await import('../src/device/recording')
  for (const compute of [false, true]) {
    const device = createRecordingDevice({ compute })
    const inspect = (doc: typeof review) => {
      const graph = executionGraph(tracing.readPolicy(doc), {
        api: compute ? 'webgpu' : 'webgl2',
        geometryWords: 5096,
        sceneWords: 32,
        textureWidth: 4096,
      })
      const plan = render.compile(render.parse(render.serialize(graph)), device.capabilities)
      return render.inspect(plan)
    }
    const raw = inspect(render.define('trace.raw', review, render.remove('output.spatial', 'feature')))
    const live = inspect(tracing.interactive(review))
    assert.equal(raw.passes.length, 4)
    assert.equal(live.passes.length, 7)
    assert.equal(
      live.resources.find((r) => r.id === 'trace.geometry')?.type,
      compute ? 'buffer' : 'texture2d',
    )
    assert.deepEqual(
      live.passes.find((p) => p.id === 'trace.begin')?.reads.map((x) => x.resource),
      ['trace.guides', 'trace.samples'],
    )
    assert(live.passes.find((p) => p.id === 'trace.begin')?.description?.includes('8 history frames'))
  }
})
