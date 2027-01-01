import test from 'node:test'
import assert from 'node:assert/strict'
import * as analysis from 'everlight-engine/observation/analysis'
import * as engine from 'everlight-engine'
import { results } from '../coverage.js'
const height = analysis.input('h', { quantity: 'height', unit: 'm' })
const result = analysis.compile(analysis.request(analysis.profile({ level: analysis.moments(height) })))
if (!result.ok) throw Error('level')
const plan = result.value
const source = { width: 4, height: 1, values: [0, 2, 4, 6], unit: 'm', quantity: 'height', role: 'bed' }
const stage = (n: number, proof: analysis.Stage['proof'], error: number): analysis.Stage => ({
  bindings: { h: analysis.grid({ ...source, values: Array(4).fill(n) }) },
  cost: 1,
  proof,
  error,
})
test('A13 / bounded and estimated evidence / use only certified ranges for early decisions', async (t) => {
  const goal = { feature: 'level', max: 0.5 }
  for (const [coarse, n] of [
    [stage(0.7, 'bound', 0.1), 1],
    [stage(0.5, 'bound', 0.1), 2],
    [stage(0.7, 'estimate', 0), 2],
  ] as const) {
    const final = await analysis.progressive(plan, [coarse, stage(0.6, 'exact', 0)], goal, 2)
    assert.equal(final.status, 'fail')
    assert.equal(final.history.length, n)
    results(t)(
      'Progressive Analysis|Progressive Evaluation',
      'verdict, stages, declared cost',
      [final.status, final.history.length, final.spent],
      ['fail', n, n],
    )
  }
  const stop = await analysis.progressive(
    plan,
    [stage(0.7, 'estimate', 0), stage(0.4, 'exact', 0)],
    goal,
    1,
  )
  assert.equal(stop.status, 'need')
  assert.equal(stop.reason, 'budget')
  const next = stage(0.4, 'exact', 0)
  await assert.rejects(
    () =>
      analysis.progressive(
        plan,
        [
          stage(0.7, 'estimate', 0),
          { ...next, bindings: { h: analysis.grid({ ...source, stamp: { revision: 1 } }) } },
        ],
        goal,
        2,
      ),
    /revisionConflict/,
  )
})
test('A13 / matched fields / preserve physical support and refuse to invent missing frequencies', async (t) => {
  const v = analysis.input('v', { quantity: 'height', unit: 'm' })
  const joint = analysis.compile(
    analysis.request(analysis.profile({ joint: analysis.correlation(analysis.pair(height, v)) })),
  )
  assert.ok(joint.ok)
  const other = { ...source, values: [6, 4, 2, 0], role: 'mirror' }
  for (const width of [4, 2]) {
    const target = { width, height: 1, origin: [0, 0], step: [4 / width, 1] } as const
    const bind = (g: typeof source) => analysis.grid(analysis.resample(g, target))
    const data = await analysis.execute(joint.value, { h: bind(source), v: bind(other) })
    assert.ok(data.ok)
    const { n, value, mass } = data.value.features.joint
    results(t)(
      '다중 스케일·다중 필드',
      'matched samples, m², Pearson',
      [n, mass!, value!],
      [width, 4, -1],
    )
  }
  const signal = {
    ...source,
    width: 128,
    values: Array.from({ length: 128 }, (_, i) => Math.cos((2 * Math.PI * 56 * i) / 128)),
  }
  const reduced = analysis.resample(signal, { width: 64, height: 1, origin: [0, 0], step: [2, 1] })
  assert.ok(Math.max(...Array.from(reduced.values)) < 0.21)
  const shifted = analysis.resample(source, { width: 4, height: 1, origin: [2, 0], step: [1, 1] })
  assert.deepEqual(Array.from(shifted.validity!), [1, 1, 2, 2])
  assert.deepEqual(
    Array.from(analysis.resample(source, { width: 2, height: 1, origin: [0, 0], step: [2, 1] }).values),
    [1, 5],
  )
  assert.throws(() => analysis.convert(source, 'kg'))
})
test('A14 · terrain provider, west half and same physical area at two spacings', async () => {
  const common = analysis.compile(analysis.request(analysis.contrast()))
  assert.ok(common.ok)
  const stages = [10, 20].map((n) => {
    const area = engine.analysisRegion(0, 0, 10)
    const at = (f: (x: number) => number) => engine.sampleTerrainGrid(f, area, n).heights
    const config = {
      width: n,
      height: n,
      origin: [-5, -5] as const,
      step: [10 / n, 10 / n] as const,
      axes: ['x', 'z'] as const,
    }
    const h = analysis.grid({
      ...config,
      role: 'bed',
      unit: 'm',
      quantity: 'height',
      values: at((x) => x + 5),
    })
    const v = analysis.grid({
      ...config,
      role: 'water',
      unit: 'normalized',
      quantity: 'ratio',
      values: at((x) => (5 - x) / 10),
    })
    const roi = analysis.region(h, [
      [-5, -5],
      [0, 5],
    ])
    assert.deepEqual(roi, [
      [0, 0],
      [n / 2, n],
    ])
    return {
      bindings: { h, v, roi },
      proof: n === 10 ? ('estimate' as const) : ('exact' as const),
      error: 0,
      cost: n * n,
    }
  })
  const run = await analysis.progressive(
    common.value,
    stages,
    { feature: 'contrast', min: -0.401, max: -0.399 },
    500,
  )
  assert.equal(run.status, 'pass')
  assert.equal(run.spent, 500)
  assert.equal(run.history.length, 2)
  for (const entry of run.history) assert.ok(Math.abs(entry.range![0] + 0.4) < 1e-6)
})
test('A12 / graph, direction and seam / constant and T-junction', async (t) => {
  const p = analysis.profile({
    junctions: analysis.network(height, 0.5),
    axis: analysis.orientation(height),
    edges: analysis.seam(height),
  })
  const q = analysis.compile(analysis.request(p))
  assert.ok(q.ok)
  const a = new Float64Array(32 * 32)
  async function run() {
    const out = await analysis.execute(q.ok ? q.value : plan, {
      h: analysis.grid({ ...source, width: 32, height: 32, values: a }),
    })
    assert.ok(out.ok)
    return out.value.features
  }
  const flat = await run()
  assert.equal(flat.axis.reason, 'constant')
  a.fill(1, 32 * 8 + 10, 32 * 8 + 23)
  for (let i = 9; i <= 20; i++) a[i * 32 + 16] = 1
  const tee = await run()
  results(t)(
    'Graph|Structural|Topology & Connectivity|Orientation Analysis',
    'branches, unit, flat status',
    [tee.junctions.value!, tee.junctions.unit, flat.axis.reason!],
    [1, 'count', 'constant'],
  )
  assert.equal(tee.junctions.value, 1)
  assert.equal(tee.edges.value, 0)
})
