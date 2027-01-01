import test from 'node:test'
import assert from 'node:assert/strict'
import * as analysis from 'everlight-engine/observation/analysis'
import * as observation from 'everlight-engine/observation'
import * as op from 'everlight-engine/operation'
import * as engine from 'everlight-engine'
import { field } from 'everlight-engine/field'
import { results } from '../coverage.js'

function read<T>(result: { ok: true; value: T } | { ok: false; error: unknown }) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const p = analysis.contrast()
const plan = read(analysis.compile(analysis.request(p)))
const coord = analysis.input('h', { quantity: 'height', unit: 'm' })
const v = analysis.input('v', { quantity: 'ratio', unit: 'normalized' })
function terrain(n = 10, options: Partial<analysis.GridInput> = {}, access: analysis.Access = {}) {
  const area = engine.analysisRegion(0, 0, 10)
  const common = {
    width: n,
    height: n,
    step: [10 / n, 10 / n] as const,
    origin: [-5, -5] as const,
    axes: ['x', 'z'] as const,
  }
  return {
    h: analysis.grid(
      {
        ...common,
        values: engine.sampleTerrainGrid((x) => x + 5, area, n).heights,
        unit: 'm',
        quantity: 'height',
        role: 'elevation',
      },
      access,
    ),
    v: analysis.grid({
      ...common,
      values: engine.sampleTerrainGrid((x) => (5 - x) / 10, area, n).heights,
      unit: 'normalized',
      quantity: 'ratio',
      role: 'moisture',
      ...options,
    }),
    roi: [
      [0, 0],
      [n, n],
    ] as analysis.Region,
  }
}
function close(x: number | undefined, y: number) {
  assert.ok(x !== undefined && Math.abs(x - y) < 1e-6, String(x))
}
test('A01 / document round trip / composable replacement and invalid inactive nodes', async (t) => {
  const inputs = op.inputs(analysis.samples)
  const mean = read(
    op.compile(op.collection.avg(inputs.pairs, op.field<number>('v')), { inputs: analysis.samples }),
  )
  const extended = analysis.profile({
    ...p.outputs,
    mean: analysis.compute(analysis.pair(coord, v), mean.document),
    slope: analysis.gradient(coord),
  })
  const doc = analysis.request(extended, ['contrast', 'mean'])
  const c = read(analysis.compile(JSON.parse(JSON.stringify(doc))))
  const d = read(await analysis.execute(c, terrain()))
  const west = read(
    await analysis.execute(c, {
      ...terrain(),
      roi: [
        [0, 0],
        [5, 10],
      ],
    }),
  )
  const check = results(t)
  check(
    'Spatial Profile|분석 프로파일|Declarative Analysis Profile',
    'serialized version, node count, active outputs',
    [c.document.profile.version, c.document.profile.nodes.length, c.features.length],
    [1, 5, 2],
  )
  // Float32 cell values are read before the double-precision reduction.
  const westValues = Array.from({ length: 5 }, (_, x) => Math.fround((9.5 - x) / 10))
  check(
    '프로파일 재합성·조건·지역',
    'normalized, west then whole',
    [west.features.contrast.value!, d.features.contrast.value!, west.features.mean.value!],
    [
      westValues[4] - westValues[0],
      Math.fround(0.05) / 2 + Math.fround(0.15) / 2 - Math.fround(0.95) / 2 - Math.fround(0.85) / 2,
      Array.from({ length: 10 }, (_, x) => Math.fround((9.5 - x) / 10)).reduce((s, x) => s + x, 0) / 10,
    ],
  )
  close(d.features.mean.value, 0.5)
  close(d.features.contrast.value, -0.8)
  assert.ok(!analysis.explain(c).some((n) => n.use === 'gradient@1'))
  for (const patch of [
    { id: 'h' },
    { from: ['missing'] },
    { use: 'other@2' },
    { read: () => 1 },
    { from: [doc.profile.nodes.at(-1)!.id] },
  ]) {
    const data = structuredClone(doc)
    Object.assign(data.profile.nodes.at(-1)!, patch)
    assert.ok(!analysis.compile(data).ok)
  }
  assert.equal(p.document.nodes.length, 3)
})
test('A02 / spatial coordinates / verify physical identity before data access', async (t) => {
  const check = results(t)
  const s = terrain(20).h
  const roi = analysis.region(s, [
    [-5, -5],
    [0, 5],
  ])
  check(
    'Coordinate Space|Bounds|Resolution|Spacing|Units|Channels',
    'axis labels, m and cells',
    [
      ...s.context.axes,
      ...s.context.origin,
      ...s.context.shape,
      ...s.context.step,
      s.channel.unit,
      s.channel.role,
    ],
    ['x', 'z', -5, -5, 20, 20, 0.5, 0.5, 'm', 'elevation'],
  )
  check(
    'Spatial Data Abstraction|Sampling & Region Selection|Regular Grid',
    'cell index',
    [...roi[0], ...roi[1]],
    [0, 0, 10, 20],
  )
  const sensor = s.pin()
  try {
    const window = sensor.read(roi)
    check(
      'Sampled Function',
      'm',
      [window.values[0], window.values[9], window.values.length],
      [0.25, 4.75, 200],
    )
  } finally {
    sensor.release()
  }
  const x = field.scalar({
    space: 'lab',
    unit: 'm',
    origin: [0, 0, 0],
    step: [2, 2, 2],
    size: [2, 2, 2],
    values: [0, 2, 0, 2, 0, 2, 0, 2],
  })
  const y = field.constant(x, 2),
    z = field.constant(x, 3)
  const flow = field.vector(x, y, z)
  check(
    '기존 필드 연산 검토|Scalar Field|Vector Field|Implicit Function',
    'm',
    [
      field.sample(x, [1, 1, 1]),
      ...field.sample(flow, [1, 1, 1]),
      field.signedDistance([1, 0, 0], [0, 0, 0], 2),
    ],
    [1, 1, 2, 3, -1],
  )
  assert.throws(() => field.sample(flow, [-1, 1, 1]), /outside/)
  assert.throws(() => field.vector(x, y, { ...z, unit: 's' }), /domain/)
  let reads = 0
  for (const opt of [{ origin: [95, -5] as const }, { sample: 'node' as const }, { unit: 'kg' }]) {
    const run = await analysis.execute(
      plan,
      terrain(10, opt, {
        onRead() {
          reads++
        },
      }),
    )
    assert.ok(!run.ok && run.error.code === 'analysis.incompatible')
  }
  assert.equal(reads, 0)
  assert.throws(() => terrain(10, { step: [1, 0] }))
  const cm = analysis.convert(
    { values: [100], width: 1, height: 1, role: 'height', unit: 'cm', quantity: 'height' },
    'm',
    0.01,
  )
  assert.equal(cm.values[0], 1)
  const mask = new Uint8Array(100).fill(2)
  mask.fill(1, 50)
  assert.equal(
    read(await analysis.execute(plan, terrain(10, { validity: mask }))).features.contrast.state,
    'need',
  )
  assert.equal(
    read(await analysis.execute(plan, terrain(10, { validity: mask }), { partial: true })).features
      .contrast.n,
    50,
  )
})
test('A03 · same serialized operation, equal-area, masked ties and degenerate regions', async () => {
  const run = async (t: analysis.Bindings) => read(await analysis.execute(plan, t)).features.contrast
  for (const n of [10, 20]) close((await run(terrain(n))).value, -0.8)
  close(
    (
      await run({
        ...terrain(),
        roi: [
          [0, 0],
          [5, 10],
        ],
      })
    ).value,
    -0.4,
  )
  const validity = new Uint8Array(100).fill(1)
  validity.fill(0, 90, 95)
  const ties = await run(terrain(10, { validity }))
  close(ties.value, -0.75)
  assert.deepEqual(ties.counts, [27, 20])
  assert.equal(
    (
      await run({
        ...terrain(),
        roi: [
          [0, 0],
          [0, 0],
        ],
      })
    ).reason,
    'empty',
  )
  assert.equal(
    (
      await run({
        ...terrain(),
        roi: [
          [0, 0],
          [2, 2],
        ],
      })
    ).reason,
    'tooFew',
  )
  assert.equal(
    (
      await run({
        ...terrain(),
        roi: [
          [0, 0],
          [1, 10],
        ],
      })
    ).reason,
    'tiedCuts',
  )
})
test('A07 · keyed reuse, changed weight and mask, detached artifacts, atomic publication', async () => {
  let calls = 0
  const options = { cache: analysis.cache() }
  const run = async (o: Partial<analysis.GridInput> = {}) =>
    read(
      await analysis.execute(
        plan,
        terrain(10, o, {
          onRead() {
            calls++
          },
        }),
        options,
      ),
    )
  const a = await run()
  await run()
  assert.equal(calls, 1)
  const mask = new Uint8Array(100).fill(1)
  mask[0] = 0
  const b = await run({ validity: mask })
  assert.equal(calls, 2)
  assert.notEqual(a.input, b.input)
  analysis.compare(a, b)
  analysis.compare(b, a)
  assert.equal(calls, 2)
  assert.notEqual(
    analysis.fingerprint(a, { contrast: 1 }).source,
    analysis.fingerprint(b, { contrast: 1 }).source,
  )
  const file = analysis.pack({
    ...a,
    features: { foo: { ...a.features.contrast, distribution: Array.from({ length: 80 }, (_, i) => i) } },
  })
  const bad = structuredClone(file)
  Object.values(bad.chunks)[0].values.pop()
  assert.throws(() => analysis.unpack(bad))
  let granted = true,
    fail = false
  const m = new Map<string, ReturnType<typeof analysis.pack>>()
  const db = analysis.repository(
    {
      async read(k) {
        return m.get(k)
      },
      publish(k, d) {
        if (fail) throw Error('disk')
        m.set(k, d)
      },
    },
    () => granted,
  )
  const key = db.save(a)
  fail = true
  assert.throws(() => db.save(b))
  assert.deepEqual(await db.load(key), a)
  const pending = db.load(key)
  granted = false
  await assert.rejects(pending)
})
test('A08 · signed differences, bounds and fixed cardinality Metrics', async () => {
  const a = read(await analysis.execute(plan, terrain()))
  const withD = (value: number) => ({ ...a, features: { contrast: { ...a.features.contrast, value } } })
  const report = analysis.compare(withD(0), withD(-1))
  const row = analysis.rows(report).rows[0]
  assert.equal(row.delta, -1)
  assert.equal(row.relative, null)
  assert.equal(analysis.compare(withD(0), withD(0.2), {}, report).rows[0].change, -0.8)
  const goals = {
    schema: 'spatial-evaluation',
    version: 1,
    checks: [{ id: 'mass', from: 'x', min: 0.7, unit: 'kg', required: true }],
  }
  for (const [interval, status] of [
    [[0.6, 0.8], 'need'],
    [[0.7, 0.8], 'pass'],
    [[0, 0.1], 'fail'],
  ] as const)
    assert.equal(analysis.evaluate(goals, { x: { interval, unit: 'kg' } }).status, status)
  const live = analysis.telemetry()
  live.publish(1, report, 512, 50, () => {})
  assert.equal(live.reader.read('ok'), 1)
  assert.equal(live.reader.series('bytes').length, 1)
  assert.throws(() =>
    live.publish(2, report, 512, 50, () => {
      throw Error('revoked')
    }),
  )
  live.dispose()
})
test('A09 / CPU plan / omit failing input and share a single transform', async (t) => {
  const spec = analysis.profile({
    power: analysis.spectrum(coord, 'power'),
    bands: analysis.spectrum(coord),
    other: analysis.moments(v),
  })
  const run = read(analysis.compile(analysis.request(spec, ['power', 'bands'])))
  const input = { h: terrain(8).h }
  const log: analysis.Trace[] = []
  const descriptors: analysis.Descriptor[] = []
  for (const share of [true, false])
    descriptors.push(read(await analysis.execute(run, input, { share, trace: (t) => log.push(t) })))
  assert.deepEqual(descriptors[0], descriptors[1])
  results(t)(
    'CPU|기존 IR 실행 구조 검토|Lazy Evaluation|Shared Intermediate Results',
    'backend, required inputs, transforms',
    [descriptors[0].provenance.backend, ...run.required, ...log.map((l) => l.transforms)],
    ['cpu', 'h', 1, 2],
  )
  assert.deepEqual(
    log.map((t) => t.transforms),
    [1, 2],
  )
  assert.ok(!(await analysis.execute(read(analysis.compile(analysis.request(spec))), input)).ok)
})
test('A10 · revoke between pin and publish, latest revision changes, cancellation', async () => {
  const grant = observation.authorize({
    id: 'a',
    scope: 'static',
    fields: ['elevation'],
    generation: 0,
    span: [0, 10],
  })
  let released = 0
  const request = analysis.execute(
    plan,
    terrain(
      10,
      {},
      {
        grant,
        onRelease() {
          released++
        },
      },
    ),
  )
  grant.revoke()
  assert.ok(!(await request).ok)
  assert.equal(released, 1)
  assert.equal(
    read(await analysis.execute(plan, terrain(10, { stamp: { revision: 1 } }))).features.contrast.reason,
    'sync',
  )
  let revision = 0
  const second = analysis.execute(plan, terrain(10, {}, { latest: () => revision }))
  revision++
  const r = await second
  assert.ok(!r.ok && r.error.code === 'analysis.revisionConflict')
  assert.ok(!(await analysis.execute(plan, terrain(), { signal: { aborted: true } })).ok)
})
