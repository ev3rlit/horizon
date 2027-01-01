import test from 'node:test'
import assert from 'node:assert/strict'
import * as a from 'everlight-engine/observation/analysis'
import * as engine from 'everlight-engine'
import { materialSpatialSource } from '@everlight/rendering/material'

const height = a.input('h', { quantity: 'height', unit: 'm' })
const close = (x: number | undefined, y: number) =>
  assert.ok(x !== undefined && Math.abs(x - y) < 1e-8, String(x))
const field = (n: number, f: (x: number, y: number) => number) =>
  Float32Array.from({ length: n * n }, (_, i) => f(i % n, Math.floor(i / n)))
function grid(values: Float32Array, options: Partial<a.GridInput> = {}) {
  const n = Math.sqrt(values.length)
  return a.grid({
    width: n,
    height: n,
    quantity: 'height',
    role: 'height',
    unit: 'm',
    step: [1 / n, 1 / n],
    values,
    ...options,
  })
}
function compile(request: unknown) {
  const c = a.compile(JSON.parse(JSON.stringify(request)))
  assert.ok(c.ok)
  return c.value
}
async function run(plan: a.Plan, h: a.Source, opts?: a.Options, roi?: a.Region) {
  const result = await a.execute(plan, roi ? { h, roi } : { h }, opts)
  assert.ok(result.ok)
  return a.unpack(JSON.parse(JSON.stringify(a.pack(result.value)))) as a.Descriptor
}
const at = (x: number) => Number(x % 8 >= 2)
const full = compile(a.request(a.structure(height, [1, 4, 8, 16])))
test('Identical marginal distribution and pitch do not imply continuous straight lines', async () => {
  const lines = field(32, at)
  const stagger = field(32, (x, y) => at(x + 4 * Math.floor(y / 4)))
  let state = 47
  const noise = lines.slice()
  for (let i = noise.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    const j = state % (i + 1)
    ;[noise[i], noise[j]] = [noise[j], noise[i]]
  }
  const [p, q, r] = await Promise.all([lines, stagger, noise].map((x) => run(full, grid(x))))
  assert.deepEqual(lines.slice().sort(), noise.sort())
  assert.deepEqual(lines.slice().sort(), stagger.sort())
  close(p.features.lines0.value, 1)
  close(p.features.lines1.value, 0)
  close(p.features.lag0_8.value, 1)
  close(q.features.lag0_8.value, 1)
  assert.ok(q.features.lines0.value! < 0.5)
  assert.ok(r.features.lines0.value! < 0.1 && r.features.lines1.value! < 0.1)
  const comparison = a.compare(p, r)
  const change = a.compare(p, q, {}, comparison)
  const [row] = a.rows(change, { feature: 'lines0' }).rows
  assert.ok(row.delta! < 0 && row.change! < 0)
  assert.equal(row.unit, 'normalized')
})
test('Rotating parallel lines swaps axes. A regular crosshatch retains two supports despite low anisotropy', async () => {
  const get = (f: (x: number, y: number) => number) => run(full, grid(field(32, f)))
  const a1 = await get((_, y) => at(y + 3))
  close(a1.features.lines0.value, 0)
  close(a1.features.lines1.value, 1)
  close(a1.features.lag1_8.value, 1)
  // Keep both sides of each step inside the valid central-difference stencil.
  const crossed = await get((x, y) => at(x + 4) + at(y + 4))
  close(crossed.features.lines0.value, 0.5)
  close(crossed.features.lines1.value, 0.5)
  close(crossed.features.direction.value, 0)
  const ramp = await get((x) => x)
  close(ramp.features.lines0.value, 1)
  close(ramp.features.lag0_1.value, 1)
  close(ramp.features.lag0_4.value, 1)
  // A ramp has no intervening minimum. High support and correlation alone do not establish a period.
})
test('Spacing, units, resampling and a non-image terrain preserve physical meaning', async () => {
  for (const n of [32, 64]) {
    const area = engine.analysisRegion(0, 0, 1)
    const values = engine.sampleTerrainGrid(
      (x) => Number(Math.sin(8 * Math.PI * (x + 0.01)) > 0),
      area,
      n,
    ).heights
    const h = grid(Float32Array.from(values), { role: 'elevation', axes: ['east', 'north'] })
    const surface = materialSpatialSource(
      {
        commit: 'base',
        boundary: 'valid',
        datum: 'neutral',
        samples: {
          width: n,
          height: n,
          extentM: [1, 1],
          heightM: Float32Array.from(values),
        },
      },
      'height',
    )
    assert.equal(surface.state, 'ok')
    const d1 = await run(full, h),
      d2 = await run(full, surface.source)
    assert.equal(d1.profile, d2.profile)
    for (const k of Object.keys(d1.features)) close(d1.features[k].value, d2.features[k].value!)
    const f = d1.features['lag0_' + n / 4]
    close(f.value, 1)
    close((f.scale![0] * n) / 4, 0.25)
    assert.throws(() => a.compare(d1, d2))
  }
  const d = await run(
    full,
    grid(
      field(32, (x, y) => x + y),
      { step: [2, 1] },
    ),
  )
  close(d.features.lines0.value, 0.2)
  close(d.features.lines1.value, 0.8)
})
test('An ROI owns its edges, plans stay lazy and global reductions are not tile averages', async () => {
  const select = a.select(height, { input: 'roi' })
  const survey = a.structure(select, [1, 2, 4, 8, 16])
  const p = a.profile({
    ...survey.outputs,
    duplicate: a.lineSupport(select, 0),
    slope: a.gradient(select, undefined, { outsideRegion: false }),
  })
  const c = compile(a.request(p, ['lines0', 'duplicate']))
  assert.deepEqual(
    a.explain(c).map((n) => [n.use, n.scope]),
    [
      ['select@1', 'local'],
      ['lineSupport@1', 'global'],
    ],
  )
  const data = grid(field(32, (x, y) => (x < 16 ? at(x) : at(y))))
  const traces: a.Trace[] = []
  const options = { cache: a.cache(), trace: (x: a.Trace) => traces.push(x) }
  const left: a.Region = [
    [0, 0],
    [16, 32],
  ]
  const d = await run(c, data, options, left)
  close(d.features.lines0.value, 1)
  close(d.features.duplicate.value, 1)
  assert.equal(traces[0].reads, 1)
  assert.equal(traces[0].cells, 512)
  await run(c, data, options, left)
  assert.equal(traces[1].reads, 0)
  close(
    (
      await run(c, data, options, [
        [16, 0],
        [32, 32],
      ])
    ).features.lines0.value,
    0,
  )
  assert.ok(!(await a.execute(c, { h: data, roi: left }, { budget: 16 })).ok)
  assert.ok(!(await a.execute(c, { h: data, roi: left }, { signal: { aborted: true } })).ok)
})
test('Flat, incomplete and unsupported cases never fake a measured zero', async () => {
  const c = compile(a.request(a.structure(height, []), ['lines0']))
  const read = async (values: Float32Array, options: Partial<a.GridInput> = {}, opts?: a.Options) => {
    const d = await run(c, grid(values, options), opts)
    const f = d.features.lines0
    assert.equal(f.unit, 'normalized')
    assert.equal(f.value, undefined)
    return [f.state, f.reason]
  }
  assert.deepEqual(await read(field(8, () => 0)), ['undefined', 'constant'])
  assert.deepEqual(await read(field(1, () => 5)), ['undefined', 'neighbors'])
  const v = field(8, at)
  const mask = field(8, () => 1)
  mask[2] = 0
  assert.deepEqual(await read(v, { validity: mask }), ['need', 'completeLines'])
  mask[2] = 2
  assert.deepEqual(await read(v, { validity: mask }), ['need', 'unknown'])
  assert.deepEqual(await read(v, { validity: mask }, { partial: true }), ['need', 'completeLines'])
  mask[2] = 3
  assert.deepEqual(await read(v, { validity: mask }, { partial: true }), ['need', 'pending'])
  assert.deepEqual(await read(v, { weights: mask }), ['need', 'uniformWeight'])
  for (const lags of [[0], [1, 1], [1.1], [-2], [Infinity]])
    assert.throws(() => a.structure(height, lags))
  const bad = structuredClone(c.document)
  Object.assign(
    bad.profile.nodes.find((x) => x.use === 'lineSupport@1')!,
    { axis: 2 },
  )
  assert.ok(!a.compile(bad).ok)
})
