import test from 'node:test'
import assert from 'node:assert/strict'
import * as a from 'everlight-engine/observation/analysis'

function read<T>(result: { ok: true; value: T } | { ok: false; error: unknown }) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const input = a.input('h', { quantity: 'height', unit: 'm' })
const roi = [
  [1, 1],
  [4, 4],
] as const
function plan(outputs: Parameters<typeof a.profile>[0]) {
  return read(a.compile(JSON.parse(JSON.stringify(a.request(a.profile(outputs))))))
}
function ramp(boundary: a.GridInput['boundary'], validity?: Uint8Array) {
  return a.grid({
    quantity: 'height',
    role: 'height',
    unit: 'm',
    width: 5,
    height: 5,
    boundary,
    values: Array.from({ length: 25 }, (_, i) => i % 5),
    validity,
  })
}
test('A05 / interior region / borrowed halo follows the source, only owned centers contribute', async () => {
  const p = plan({
    slope: a.gradient(input, roi),
    axis: a.orientation(a.select(input, roi)),
    restricted: a.gradient(input, roi, { outsideRegion: false }),
    restrictedAxis: a.orientation(a.select(input, roi), { outsideRegion: false }),
    center: a.moments(a.select(input, roi)),
  })
  for (const boundary of ['repeat', 'valid', 'clamp'] as const) {
    const traces: a.Trace[] = []
    const result = read(await a.execute(p, { h: ramp(boundary) }, { trace: (t) => traces.push(t) }))
    const { slope, axis, restricted, restrictedAxis, center } = result.features
    assert.deepEqual([slope.n, slope.value, slope.mass, axis.n, axis.value], [9, 1, 9, 9, 1])
    assert.deepEqual(
      [restricted.n, restricted.value, restrictedAxis.n, center.n, center.value],
      [1, 1, 1, 9, 2],
    )
    assert.deepEqual([traces[0].reads, traces[0].cells, traces[0].bytes], [2, 25 + 9, 34 * 9])
  }
})

test('A05 / single left-edge center / only true domain edges clamp or wrap', async () => {
  const p = plan({
    edge: a.gradient(input, [
      [0, 2],
      [1, 3],
    ]),
  })
  for (const [boundary, expected] of [
    ['valid', undefined],
    ['clamp', 0.5],
    ['repeat', 1.5],
  ] as const) {
    const { edge } = read(await a.execute(p, { h: ramp(boundary) })).features
    assert.equal(edge.value, expected)
    assert.equal(edge.n, expected === undefined ? 0 : 1)
  }
  const validity = new Uint8Array(25).fill(1)
  validity[6] = 3 // a corner lies outside the central stencil
  assert.equal(read(await a.execute(p, { h: ramp('repeat', validity) })).features.edge.value, 1.5)
  validity[14] = 3 // the actual wrapped neighbor
  const delayed = read(await a.execute(p, { h: ramp('repeat', validity) }, { partial: true })).features
    .edge
  assert.deepEqual([delayed.state, delayed.reason, delayed.missing], ['need', 'pending', 1])
})

test('A05 / lagged pairs / outside samples are an explicit profile choice', async () => {
  const lag = (outsideRegion: boolean) =>
    a.correlation(a.select(a.pair(input, input, { offset: [1, 0], outsideRegion }), roi))
  const p = plan({ inside: lag(false), borrowed: lag(true) })
  const { inside, borrowed } = read(await a.execute(p, { h: ramp('valid') })).features
  assert.deepEqual([inside.n, borrowed.n], [6, 9])
  assert.ok(Math.abs(borrowed.value! - 1) < 1e-12)
})

test('A19 / halo and FFT / reject an underfunded working set before reading, release once', async () => {
  let reads = 0,
    releases = 0
  const n = 64 * 64
  const h = a.grid(
    {
      quantity: 'height',
      unit: 'm',
      role: 'height',
      width: 64,
      height: 64,
      values: Float64Array.from({ length: n }, (_, i) => i % 64),
    },
    { onRead: () => reads++, onRelease: () => releases++ },
  )
  const power = plan({ power: a.spectrum(input, 'power') })
  const slope = plan({ slope: a.gradient(input, roi) })
  // Source + decoded mask + default mass + four derivative planes with masks.
  const haloBytes = 25 * (9 + 9 + 4 * 9)
  for (const [program, budget] of [
    [power, 9 * n],
    [power, (9 + 9 + 16 + 8) * n],
    [slope, haloBytes - 1],
  ] as const) {
    const r = await a.execute(program, { h }, { budget })
    assert.ok(!r.ok && r.error.code === 'analysis.budget')
  }
  assert.equal(reads, 0)
  assert.equal(releases, 3)
  assert.equal(read(await a.execute(slope, { h }, { budget: haloBytes })).features.slope.value, 1)
  const cache = a.cache()
  const high = read(await a.execute(power, { h }, { budget: n * 90, cache })).features.power
  assert.equal(high.distribution?.length, n)
  assert.equal(high.value, (64 ** 2 - 1) / 12)
  const under = await a.execute(power, { h }, { budget: n * 8 - 1, cache })
  assert.ok(!under.ok && under.error.code === 'analysis.budget')
  const cached = read(await a.execute(power, { h }, { budget: n * 8, cache })).features.power
  assert.deepEqual(cached, high)
  assert.equal(reads, 2)
  assert.equal(releases, 7)
})
