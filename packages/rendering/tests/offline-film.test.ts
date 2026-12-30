import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render as produce, shutter, type OutputJob } from '@everlight/cinematic-production'
import { renderFilm, combineFilms, displayFilm, memoryFilmStore, type Film } from '../src/offline/film'
import type { Integrator } from '../src/offline/types'
import { EngineFault } from '../src/engine'

const key = 'fixed-build/seed1306/time7.68'
const options = { key, width: 33, height: 2, spp: 64 }
const engine: Integrator = {
  sample: (x, y, n) => ({
    emission: [n / (n + 1), n / 7, 0],
    direct: [x / 9, 0, 0],
    indirect: [0, 0, y / 11],
  }),
  center: (x, y) => ({ depth: x + y, normal: [0, 0, 1], instance: x }),
}
const code = (reason: string) => (e: unknown) =>
  e instanceof EngineFault && e.data.code === 'render.' + reason

function compare(first: Film, actual: Film) {
  for (const key of [
    'emission',
    'direct',
    'indirect',
    'radiance',
    'counts',
    'variance',
    'depth',
    'normal',
    'instance',
  ] as const)
    assert.deepEqual(new Uint8Array(actual[key].buffer), new Uint8Array(first[key].buffer), key)
}

test('64 paths, 16 then 48 new, reverse tiles and a completed prefix are byte-identical', async () => {
  const plain = await renderFilm(engine, options)
  assert.equal(plain.paths, 64 * 66)
  assert.ok(plain.counts.every((n) => n === 64))
  assert.ok(plain.variance.every((v) => v > 0))
  const checkpoint = memoryFilmStore()
  await renderFilm(engine, { ...options, spp: 16, checkpoint })
  const resumed = await renderFilm(engine, { ...options, checkpoint, resume: true })
  assert.equal(resumed.paths, 48 * 66)
  compare(plain, resumed)
  compare(plain, await renderFilm(engine, { ...options, order: 'reverse' }))
  const restored = await renderFilm(
    {
      ...engine,
      sample() {
        throw Error('Unexpected sample')
      },
    },
    { ...options, checkpoint, resume: true },
  )
  compare(plain, restored)
  assert.equal(restored.paths, 0)
  for (const changed of [
    { key: 'other-seed' },
    { key: 'other-asset' },
    { key: 'other-build' },
    { shutter: 1 },
    { width: 32 },
  ])
    await assert.rejects(
      renderFilm(engine, { ...options, ...changed, checkpoint, resume: true }),
      code('resume.key'),
    )
  await assert.rejects(
    renderFilm(engine, { ...options, spp: 16, checkpoint, resume: true }),
    code('resume.range'),
  )
})
test('a cancelled view releases its writer, preserves its prefix and leaves a sibling untouched', async () => {
  const abort = new AbortController()
  const checkpoint = memoryFilmStore()
  const left = renderFilm(engine, {
    ...options,
    checkpoint,
    signal: abort.signal,
    onProgress({ tile, count }) {
      assert.equal(tile, 0)
      assert.equal(count, 4)
      abort.abort()
    },
  })
  const right = renderFilm(engine, { ...options, checkpoint: memoryFilmStore() })
  await assert.rejects(renderFilm(engine, { ...options, checkpoint }), code('job.busy'))
  await assert.rejects(left, code('job.cancelled'))
  const recovered = await renderFilm(engine, { ...options, checkpoint, resume: true })
  assert.equal(recovered.paths, 64 * 66 - 4 * 64)
  compare(recovered, await right)
  compare(await renderFilm(engine, options), recovered)
})
test('a superseded lease cannot replace the previous prefix; invalid input never completes', async () => {
  const checkpoint = memoryFilmStore()
  const original = await renderFilm(engine, { ...options, spp: 3, checkpoint })
  let active = true
  await assert.rejects(
    renderFilm(
      {
        ...engine,
        sample: (x, y, n) => {
          active = false
          return engine.sample(x, y, n)
        },
      },
      { ...options, checkpoint, resume: true, authorize: () => active },
    ),
    code('job.cancelled'),
  )
  const restored = await renderFilm(engine, { ...options, checkpoint, resume: true, spp: 3 })
  compare(original, restored)
  assert.equal(restored.paths, 0)
  await assert.rejects(renderFilm(engine, { ...options, spp: 0 }), code('film.options'))
  await assert.rejects(renderFilm(engine, { ...options, resume: true }), code('resume.missing'))
  await assert.rejects(
    renderFilm(
      { ...engine, sample: () => ({ emission: [NaN, 0, 0], direct: [0, 0, 0], indirect: [0, 0, 0] }) },
      options,
    ),
    code('film.invalid'),
  )
})

const setup: OutputJob = {
  schema: 'cinematic.job.1',
  destination: 'offline',
  scene: 'frame',
  source: 'studio',
  view: 'left',
  api: 'cpu',
  revision: '1',
  frameRange: [0, 185],
  width: 1,
  height: 1,
  samples: 4,
  cuts: [],
  auxiliary: true,
}
function exposure(i: number) {
  return renderFilm(
    { ...engine, sample: () => ({ emission: [i + 1, 0, 0], direct: [0, 0.5, 0], indirect: [0, 0, 0] }) },
    { key: 'exposure-' + i, width: 1, height: 1, spp: 64, shutter: i },
  )
}
test('production uses one weighted linear average, one display transform and one audio packet', async () => {
  for (const [frame, cuts, expected] of [
    [0, [], 2],
    [184, [184], 2],
    [184, [], 4],
  ] as const) {
    const job = { ...setup, cuts }
    const times: number[] = []
    let display = 0,
      audio = 0,
      center = 0
    const result = await produce(job, frame, {
      authorize: () => true,
      sample: async (time, index) => {
        times.push(time)
        return (await exposure(index)).radiance
      },
      center: (time) => {
        center++
        assert.equal(time, frame / 24)
        return { depth: Float32Array.of(4), ids: Uint32Array.of(8) }
      },
      display: (linear) => {
        display++
        const bytes = displayFilm({ ...job, radiance: linear }, 0.25, { curve: 'linear', bloom: 0 })
        linear.fill(-1)
        return bytes
      },
      audio: (start, end) => {
        audio++
        assert.deepEqual([start, end], [frame * 2000, frame * 2000 + 2000])
        return new Int16Array(4000)
      },
    })
    assert.ok(result.ok)
    assert.deepEqual(
      times,
      shutter(frame, 4, cuts).map((x) => x.time),
    )
    assert.equal(times.length, expected)
    assert.deepEqual([display, audio, center], [1, 1, 1])
    assert.deepEqual(result.value.linear, Float32Array.of(expected === 2 ? 1.5 : 2.5, 0.5, 0))
    assert.deepEqual(result.value.rgb, Uint8Array.of(expected === 2 ? 165 : 207, 99, 0))
  }
})

test('shutter layers keep centre metadata, and editing display leaves all linear values intact', async () => {
  const samples = await Promise.all([0, 1, 2, 3].map(exposure))
  const weighted = samples.map((film) => ({ film, weight: 0.25 }))
  const center = {
    depth: Float64Array.of(42),
    normal: Float64Array.of(1, 0, 0),
    instance: Int32Array.of(7),
  }
  const film = combineFilms(weighted, center)
  assert.equal(film.paths, 256)
  assert.equal(film.counts[0], 256)
  assert.equal(film.instance[0], 7)
  assert.equal(film.depth[0], 42)
  assert.deepEqual(film.radiance, Float64Array.of(2.5, 0.5, 0))
  assert.throws(() => combineFilms(weighted), code('film.center'))
  assert.throws(() => combineFilms(weighted.slice(1), center), code('film.weight'))
  const before = structuredClone(film)
  assert.deepEqual(displayFilm(film, 1, { curve: 'linear', bloom: 0 }), Uint8Array.of(255, 188, 0))
  assert.notDeepEqual(displayFilm(film, 1), displayFilm(film, 0.2))
  compare(before, film)
})
test('production shutter preserves tiny bounce terms and rejects changed exposure sums', async () => {
  const films = await Promise.all(
    [0, 1, 2, 3].map((shutter) =>
      renderFilm(
        {
          ...engine,
          sample: () => ({
            emission: [shutter ? 0 : 1e6, 0, 0],
            direct: [0.1, 0, 1],
            indirect: [0.01, 0, 0],
          }),
        },
        { ...options, width: 1, height: 1, spp: 16, shutter },
      ),
    ),
  )
  const samples = films.map((film) => ({ film, weight: 0.25 }))
  const linear = new Float64Array(3)
  for (const { film, weight } of samples)
    for (let c = 0; c < 3; c++) linear[c] += weight * film.radiance[c]
  const combined = combineFilms(samples, films[0], linear)
  assert.ok(combined.maxPassError < 1e-12)
  assert.ok((combined.maxRoundingError ?? 0) > 1e-12)
  assert.equal(combined.indirect[0], 0.01)
  assert.throws(() => combineFilms(samples, films[0], linear.subarray(1)), code('film.shutter'))
  linear[0] += 0.5
  assert.throws(() => combineFilms(samples, films[0], linear), code('film.shutter'))
  films[1].radiance[2] += 0.125
  assert.equal(combineFilms(samples, films[0]).maxPassError, 0.03125)
})
test('film reports the independent path rounding discrepancy while displaying the sum of its layers', async () => {
  const film = await renderFilm(
    { ...engine, sample: () => ({ emission: [1e6, 0, 0], direct: [0.1, 0, 0], indirect: [0, 0, 0] }) },
    { ...options, width: 1, height: 1, spp: 9 },
  )
  const independent =
    Array(9)
      .fill(1e6 + 0.1)
      .reduce((s, v) => s + v, 0) / 9
  const total = film.emission[0] + film.direct[0] + film.indirect[0]
  assert.equal(film.radiance[0], total)
  assert.equal(film.maxRoundingError, Math.abs(total - independent))
  assert.ok(film.maxRoundingError > 0)
  assert.ok(film.maxPassError <= 1e-12)
})
test('constant fields remain constant through the bloom pyramid, a bright centre spreads', () => {
  const width = 17,
    height = 13,
    radiance = new Float64Array(width * height * 3).fill(0.35)
  const input = { width, height, radiance }
  assert.deepEqual(displayFilm(input, 1), displayFilm(input, 1, { bloom: 0 }))
  radiance.fill(0)
  const center = Math.floor((width * height) / 2) * 3
  radiance[center] = 4
  const rgb = displayFilm(input, 1, { curve: 'linear' })
  assert.ok(rgb[center - 3] > 0 && rgb[center + 3] > 0)
  assert.equal(rgb[center], 255)
})

test('linear haze halves contrast over the declared distance, preserves sky and never edits transport', () => {
  const rgb = Float64Array.of(0, 0, 0, 1, 0, 0, 1, 0, 0)
  const depth = Float64Array.of(0, 10, 20)
  const snapshot = rgb.slice()
  const image = { width: 3, height: 1, radiance: rgb }
  const haze = { extinctionPerM: Math.log(2) / 10, radiance: [0, 0.5, 1] as const }
  const settings = { curve: 'linear', bloom: 0 } as const
  const expected = displayFilm(
    { ...image, radiance: Float64Array.of(0, 0, 0, 0.5, 0.25, 0.5, 0.25, 0.375, 0.75) },
    0.5,
    settings,
  )
  const draw = (v = depth) => displayFilm({ ...image, depth: v }, 0.5, { ...settings, haze })
  assert.deepEqual(draw(), expected)
  assert.deepEqual(rgb, snapshot)
  assert.throws(() => draw(Float64Array.of(1, -3, 1)), code('film.invalid'))
  assert.throws(() => displayFilm(image, 1, { haze }), code('film.display'))
  assert.throws(
    () => displayFilm({ ...image, depth }, 1, { haze: { ...haze, extinctionPerM: -0.1 } }),
    code('film.display'),
  )
})
