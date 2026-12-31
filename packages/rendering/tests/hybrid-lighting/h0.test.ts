import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as tracing from '@everlight/rendering/tracing'
import * as observations from '../../../../examples/rendering/spatial-scan/hybrid-observations'
import { travel } from '../../../../examples/rendering/spatial-scan/hybrid-travel'
import * as metrics from '../../src/lighting/metrics'

const fixture = JSON.parse(
  readFileSync(
    new URL(
      '../../../../docs/features/rendering/precomputed-lighting/fixtures/02/observations.json',
      import.meta.url,
    ),
    'utf8',
  ),
)
test('camera travel is pinned to the 02 Node trajectory despite browser sine rounding', () => {
  assert.equal(travel.length, fixture.frames)
  assert.equal(
    createHash('sha256').update(JSON.stringify(travel)).digest('hex'),
    'cd6bf4db5ff7a871b10314379a24bd532c4cb1ef81a69b157298f31407499ce6',
  )
  for (const [i, value] of travel.entries())
    assert(Math.abs(value - Math.sin((Math.PI * (i / fixture.hz)) / 12)) <= Number.EPSILON)
  assert(Object.isFrozen(travel))
})
test('five original and edited cameras, two independent R seeds and 60 Hz motion match the pinned shot keys', () => {
  assert.equal(observations.views.length, 5)
  assert.deepEqual(observations.segments, fixture.segments)
  assert.equal(observations.frameCount, fixture.frames)
  assert.equal(observations.hz, fixture.hz)
  for (const [index, v] of observations.views.entries()) {
    const pin = fixture.views[index]
    assert.deepEqual(
      { ...v },
      {
        id: pin.id,
        shot: pin.shot,
        detail: pin.detail,
        field: pin.field,
        values: pin.values,
        size: pin.size,
      },
    )
    assert.equal(observations.view(v.id), v)
    const play = observations.playback(v)
    const pair = observations.reference(v)
    assert.equal(pair[0].frame, pair[1].frame)
    assert.deepEqual(
      pair.map((ref) => {
        const p = tracing.readPolicy(ref.document)
        return [p.seed, p.spp]
      }),
      [
        [1306, 256],
        [1879, 256],
      ],
    )
    for (const segment of observations.segments) {
      const side = segment === 'edit' ? 1 : 0
      const still = segment === 'cold' ? pair[0].frame : play(segment)
      assert.deepEqual(
        [still.time, still.sourceKey, still.viewKey],
        [7.68, pin.source[side], pin.stillView[side]],
      )
      const hash = createHash('sha256')
      for (let i = 0; i < fixture.frames; i++) {
        const frame = play(segment, i)
        assert.equal(frame.time, i / 60)
        hash.update(JSON.stringify([i, frame.time, frame.sourceKey, frame.viewKey]) + '\n')
      }
      assert.equal(hash.digest('hex'), pin.motion[side])
    }
    assert.throws(() => play('cold', 720), RangeError)
    assert.throws(() => play('cold', -0.5), RangeError)
  }
  assert.throws(() => observations.view('missing'))
})

function recording(n = 720) {
  const size = observations.views[1].size
  const grids = {
    visibility: size,
    depth: size,
    surface: size,
    lighting: size,
    composite: size,
    present: size,
  }
  const rows = observations.segments.flatMap((segment, part) =>
    Array.from({ length: n }, (_, id) => {
      const base = ((part * n + id) * 1000) / 60
      return {
        segment,
        id,
        time: id / 60,
        input: base,
        ready: base + 0.25,
        submit: base + 1,
        done: base + 2,
        shown: base + 3,
        presentedId: id,
        pending: 1,
        viewKey: String(id),
        sourceKey: 's',
        grids,
      }
    }),
  )
  return { size, frames: n, rows, unit: 'ms' as const, start: 0 }
}

test('the host driver keeps one world, drains segment boundaries, and stops on lost device or resize', async () => {
  const v = observations.view('basin-fhd')
  const grids = recording(1).rows[0].grids
  const canvas = { width: v.size[0], height: v.size[1] }
  let active = 0,
    peak = 0
  const host: observations.Measurement = {
    api: 'webgl2',
    canvas,
    draw(_frame, _segment, index) {
      if (index === 0) assert.equal(active, 0)
      peak = Math.max(++active, peak)
      return {
        grids,
        done: new Promise<void>((resolve) =>
          setTimeout(() => {
            active--
            resolve()
          }, 0),
        ),
      }
    },
  }
  const smoke = await observations.record(v, 3, host)
  assert.equal(peak, 2)
  assert.equal(active, 0)
  assert.equal(smoke.rows.length, 12)
  assert.ok(
    metrics
      .measure(smoke, observations.segments)
      .segments.every((s) => s.throughput === 'smoke' && s.display === 'smoke'),
  )
  const lost = () => ({ grids, done: Promise.reject(new Error('device lost')) })
  await assert.rejects(observations.record(v, 1, { ...host, draw: lost }), /device lost/)
  await assert.rejects(
    observations.record(v, 1, {
      ...host,
      canvas: { width: 960, height: 540 },
      draw: () => ({ grids, done: Promise.resolve() }),
    }),
  )
  const stop = new AbortController()
  stop.abort()
  await assert.rejects(observations.record(v, 1, { ...host, signal: stop.signal }), {
    name: 'AbortError',
  })
})
test('only explicit pending startup can extend the cold direct display before B is ready', () => {
  const cold = { stats: { policy: 'direct' } }
  const linking = { stats: { policy: 'direct', preparing: true } }
  const ready = { stats: { policy: 'hybrid', preparing: false } }
  assert.deepEqual(metrics.validatePolicy([cold, linking, linking, ready, ready], 'hybrid'), {
    firstReady: 3,
    readyFrames: 2,
  })
  assert.equal(metrics.validatePolicy([cold, cold], 'direct').firstReady, 0)
  for (const rows of [
    [ready],
    [cold, linking],
    [cold, cold, ready],
    [cold, ready, linking, ready],
    [cold, { stats: { ...ready.stats, unsupported: 'device lost' } }],
    [cold, { stats: { ...ready.stats, preparing: true } }],
  ])
    assert.throws(() => metrics.validatePolicy(rows, 'hybrid'))
  assert.throws(() => metrics.validatePolicy([cold, linking], 'direct'))
})
test('completed work, physical presentation, short smoke and startup are independent', () => {
  const record = recording()
  const summarize = (input: metrics.Recording) =>
    metrics.measure(input, observations.segments).segments[0]
  assert.equal(summarize(record).throughput, 'pass')
  assert.equal(summarize(record).display, 'pass')
  assert.equal(summarize(recording(12)).throughput, 'smoke')
  assert.equal(summarize(recording(1)).completed.fps, null)
  const last = record.rows[719]
  last.done += 0.01
  assert.equal(summarize(record).throughput, 'fail')
  assert.equal(summarize(record).display, 'pass')
  last.done -= 0.01
  const r = record.rows
  const noTimes = r.map((row) => ({ ...row, shown: null }))
  assert.equal(summarize({ ...record, rows: noTimes }).display, 'unknown')
  assert.throws(() =>
    summarize({ ...record, rows: [{ ...noTimes[0], repeated: true }, ...noTimes.slice(1)] }),
  )
  const long = (count: number) =>
    summarize({
      ...record,
      rows: r.map((row, i) => (i % 2 && i < 2 * count ? { ...row, done: row.done + 1 } : row)),
    })
  assert.equal(long(35).throughput, 'pass')
  assert.equal(long(36).throughput, 'fail')
  r[12].done = r[13].done
  assert.equal(summarize(record).completed.ties, 1)
  assert.equal(metrics.firstDisplay(20, 20 + 1000 / 60, true), 'pass')
  assert.equal(metrics.firstDisplay(20, 37, true), 'fail')
  assert.equal(metrics.firstDisplay(20, 20, false), 'fail')
  assert.equal(metrics.firstDisplay(20, null, true), 'unknown')
  assert.equal(metrics.editLatency(Array(19).fill(12), 0).status, 'unknown')
  assert.equal(metrics.editLatency([...Array(19).fill(1000 / 30), 40], 0).status, 'pass')
  assert.equal(metrics.editLatency([...Array(18).fill(1000 / 30), 40, 40], 0).status, 'fail')
  assert.equal(metrics.editLatency(Array(20).fill(1), 1).status, 'fail')
})
test('one reduced stage, reordered or incomplete row, bad unit and duplicate completion are rejected', () => {
  const data = recording(12)
  const measure = (input: metrics.Recording) => metrics.measure(input, observations.segments)
  const change = (delta: Partial<metrics.FrameRecord>) =>
    measure({ ...data, rows: data.rows.map((row, i) => (i === 1 ? { ...row, ...delta } : row)) })
  const grids = data.rows[1].grids
  for (const key of Object.keys(grids))
    assert.throws(() => change({ grids: { ...grids, [key]: [1280, 720] } }))
  for (const patch of [
    { done: null },
    { viewKey: '0' },
    { id: 0 },
    { time: 1 / 24 },
    { pending: 3 },
    { done: 0 },
    { input: NaN },
    { ready: Infinity },
    { synthetic: true },
    { presentedId: 0 },
  ]) {
    assert.throws(() => change(patch))
  }
  assert.throws(() => measure({ ...data, rows: data.rows.slice(1) }))
  assert.throws(() => measure({ ...data, unit: 's' as 'ms' }))
})
test('raw ranges cannot be duplicated, skipped, denoised or supplied by a single seed', () => {
  const pair = observations.seeds.map((seed) => ({
    seed,
    raw: true,
    ranges: [
      [0, 64],
      [64, 256],
    ] as const,
  }))
  metrics.verifySamples(pair, observations.seeds)
  for (const bad of [
    { seed: 1306 },
    { raw: false },
    { ranges: [[0, 255]] as const },
    {
      ranges: [
        [0, 5],
        [4, 256],
      ] as const,
    },
    {
      ranges: [
        [0, 2],
        [3, 256],
      ] as const,
    },
  ]) {
    assert.throws(() => metrics.verifySamples([pair[0], { ...pair[1], ...bad }], observations.seeds))
  }
  assert.throws(() => metrics.verifySamples([pair[0]], observations.seeds))
})
test('physical checks keep a dark control and unsupported, stale or unobserved pixels out of the pass state', () => {
  const input = {
    sky: 1,
    irradiance: [Math.PI, Math.PI, Math.PI],
    axes: [1.0625, 0.09375, 0.0625],
    closed: 0.05,
    open: 1,
    noise: 0.01,
  } as const
  assert.deepEqual(metrics.physical(input), { uniform: true, directional: true, wall: 'pass' })
  assert.equal(metrics.physical({ ...input, closed: 0.051 }).wall, 'fail')
  assert.equal(metrics.physical({ ...input, open: 0.01 }).wall, 'unknown')
  assert.equal(metrics.physical({ ...input, axes: [0.0625, 0.09375, 1.0625] }).directional, false)
  assert.equal(
    metrics.physical({ ...input, irradiance: [Math.PI, Math.PI, Math.PI ** 2] }).uniform,
    false,
  )
  const full = () => Array(10).fill(1)
  const coverage = {
    mask: full(),
    confidence: [0, ...Array(9).fill(0.8)],
    support: full(),
    published: full(),
    current: full(),
    count: full(),
  }
  assert.equal(metrics.convergence(coverage, 2000).pass, true)
  assert.equal(metrics.convergence(coverage, 2000.01).pass, false)
  for (const prop of ['mask', 'published', 'current', 'support', 'count']) {
    assert.throws(() => metrics.convergence({ ...coverage, [prop]: Array(10).fill(0) }, 1000))
  }
  coverage.confidence[1] = 0.79
  assert.equal(metrics.convergence(coverage, 2000).pass, false)
})
test('linear light is conserved, scored before display, and protected across regions and noise', () => {
  const film = (v: number) => ({
    emission: [0, 0, 0],
    direct: [0, 0, 0],
    indirect: [v, v, v],
    total: [v, v, v],
  })
  const score = (a: number, b: number) =>
    metrics.compare([1, 1], [0, 0, 1, 1], [film(a), film(b), film(1.95), film(2.05)]).indirect
  const good = score(1, 1.2),
    quiet = score(1.98, 1.95)
  assert.equal(metrics.quality([good], [quiet]), 'pass')
  assert.equal(metrics.quality([quiet], [quiet]), 'unknown')
  assert.equal(metrics.quality([score(1, 1.19)], [quiet]), 'fail')
  assert.equal(metrics.quality([score(1, 1.3), score(1, 1.1)], [quiet]), 'pass')
  assert.equal(metrics.quality([good], [score(1.98, 1.7)]), 'regression')
  assert.throws(() =>
    metrics.compare(
      [1, 1],
      [0, 0, 1, 1],
      [{ ...film(1), direct: [1, 1, 1] }, film(1), film(2), film(2)],
    ),
  )
  assert.throws(() => metrics.compare([1, 1], [1, 0, 1, 1], [film(1), film(1), film(2), film(2)]))
})
