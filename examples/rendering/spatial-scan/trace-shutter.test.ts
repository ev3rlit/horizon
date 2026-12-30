import assert from 'node:assert/strict'
import { test } from 'node:test'
import { digest } from 'everlight-engine/cinematic/data'
import { integrateShutter } from './trace-shutter'

const job = { shot: 'desert', frame: 184, size: [1, 1] } as const
const fake = async (time: number, index: number, spp: number) => {
  const channels = (v: number) => new Float32Array(3).fill(v)
  const intensity = index === 0 ? 2 ** 24 : 1
  return {
    api: 'webgpu' as const,
    viewKey: String(time),
    sourceKey: 'basin',
    stats: { accepted: 0, historyLength: 0, submissions: 2, builds: 0, uploads: 0, triangles: 2 },
    film: {
      key: 'sum' + index,
      width: 1,
      height: 1,
      spp,
      paths: spp,
      counts: Uint32Array.of(spp),
      emission: channels(intensity),
      direct: channels(0),
      indirect: channels(0),
      radiance: channels(intensity),
      depth: Float32Array.of(index + 2),
      instance: Int32Array.of(index + 11),
    },
    restored: { direct: channels(2), indirect: channels(0), radiance: channels(intensity + 2) },
  }
}

test('four production exposures use double precision linear light and independent centre guides', async () => {
  const { report, raw, restored, rgb } = await integrateShutter('webgpu', job, fake)
  assert.deepEqual(
    report.shutters.map((x) => x.time),
    [-3, -1, 1, 3].map((t) => (16 * 184 + t) / 384),
  )
  assert.deepEqual(
    report.shutters.map((x) => x.weight),
    [0.25, 0.25, 0.25, 0.25],
  )
  assert.equal(report.paths, 4 * 256)
  assert.equal(report.auxiliaryPaths, 1)
  assert.equal(raw[0], (2 ** 24 + 3) / 4)
  assert.equal(restored[0], raw[0] + 2)
  assert.equal(report.viewKey, String(184 / 24))
  assert.equal(report.digests.depth, digest(new Uint8Array(Float32Array.of(1).buffer)))
  assert.equal(report.digests.ids, digest(new Uint8Array(Uint32Array.of(10).buffer)))
  assert.equal(report.pcmBytes, 8000)
  assert.equal(report.rgb, digest(rgb))
  assert.equal(report.maxPassError, 0)
})

test('first frame and cut start trim both negative offsets and renormalize', async () => {
  for (const frame of [0, 184]) {
    const { report } = await integrateShutter(
      'webgpu',
      { ...job, frame, cut: frame !== 0, spp: 16 },
      fake,
    )
    assert.deepEqual(
      report.shutters.map((x) => x.time),
      [1, 3].map((t) => (16 * frame + t) / 384),
    )
    assert.deepEqual(
      report.shutters.map((x) => x.weight),
      [0.5, 0.5],
    )
    assert.equal(report.paths, 2 * 16)
    assert.equal(report.zone, frame ? 'cut' : 'open')
  }
})

test('wrong identities, reused history, incorrect counts and inconsistent passes never publish', async () => {
  const mutations: ((r: Awaited<ReturnType<typeof fake>>) => void)[] = [
    (r) => (r.sourceKey = 'second'),
    (r) => (r.viewKey = String((16 * 184 - 3) / 384)),
    (r) => (r.film.key = 'sum0'),
    (r) => r.stats.accepted++,
    (r) => r.film.counts[0]--,
    (r) => r.film.paths--,
    (r) => (r.film.indirect[1] = NaN),
    (r) => (r.restored.radiance[1] = 9),
  ]
  for (const mutate of mutations) {
    await assert.rejects(
      integrateShutter('webgpu', job, async (...args) => {
        const result = await fake(...args)
        if (args[1] === 1) mutate(result)
        return result
      }),
      /shutter/i,
    )
  }
})

test('cancellation prevents subsequent shutter or centre observations', async () => {
  const stop = new AbortController()
  let calls = 0
  await assert.rejects(
    integrateShutter('webgpu', { ...job, signal: stop.signal }, async (...args) => {
      calls++
      stop.abort()
      return fake(...args)
    }),
    /cancelled/,
  )
  assert.equal(calls, 1)
})
