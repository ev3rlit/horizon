import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as a from 'everlight-engine/observation/analysis'
import { results } from '../coverage.js'
import { materialFixture } from '../material.js'

test('A07 / identical content and distinct raw maps / one acquisition, typed chunks, fingerprint', async (t) => {
  const check = results(t)
  const v = a.input('v', { quantity: 'ratio', unit: 'normalized' })
  const plan = a.compile(
    a.request(
      a.profile({
        avg: a.moments(v),
        hist: a.histogram(v, [0, 0.5, 1]),
        power: a.spectrum(v, 'power'),
        labels: a.components(v, 0.5),
        graph: a.network(v, 0.5),
      }),
    ),
  )
  assert.ok(plan.ok)
  let reads = 0
  const cache = a.cache()
  async function run(shift: number) {
    const source = a.grid(
      {
        width: 8,
        height: 8,
        quantity: 'ratio',
        unit: 'normalized',
        role: 'moisture',
        values: Array.from({ length: 64 }, (_, i) => +((i + shift) % 8 === 3)),
      },
      {
        onRead() {
          reads++
        },
      },
    )
    if (!plan.ok) throw Error('compile')
    const r = await a.execute(plan.value, { v: source }, { cache })
    assert.ok(r.ok)
    return r.value
  }
  const first = await run(0)
  const hit = await run(0)
  assert.equal(reads, 1)
  const moved = await run(1)
  check('Content-addressed Cache', 'window reads', [reads], [2])
  const archive = a.pack(hit)
  const restored = a.unpack(JSON.parse(JSON.stringify(archive)))
  assert.deepEqual(restored, first)
  assert.ok(Object.keys(archive.chunks).length)
  const one = a.fingerprint(first, { avg: 1 }),
    two = a.fingerprint(moved, { avg: 1 })
  check(
    'Spatial Descriptor|Spatial Fingerprint|Descriptor|Descriptor & Fingerprint',
    'normalized',
    [one.vector[0], two.vector[0], one.source === two.source],
    [0.125, 0.125, false],
  )
  check('Histogram', 'm²', first.features.hist.distribution!, [56, 8])
  check(
    'Spectrum',
    'ratio²',
    [
      first.features.power.distribution!.length,
      first.features.power.distribution!.reduce((x, y) => x + y, 0),
    ],
    [64, 7 / 64],
  )
  const shape = first.features.labels.details as { ids: number[] }
  const map = a.math.components(
    { width: 8, height: 8, values: Array.from({ length: 64 }, (_, i) => +(i % 8 === 3)) },
    0.5,
  )
  assert.deepEqual(shape.ids, map.ids)
  const mapped = a.pack({
    ...first,
    features: { map: { ...first.features.labels, details: { labels: Array.from(map.labels) } } },
  })
  const grid = a.unpack(mapped)
  assert.equal(grid.schema, 'spatial-descriptor')
  const labels = (grid.features.map.details as { labels: number[] }).labels
  assert.deepEqual(
    labels,
    Array.from({ length: 64 }, (_, i) => (i % 8 === 3 ? 3 : -1)),
  )
  const graph = first.features.graph.details as { edges: unknown[]; vertices: number[] }
  check(
    'Spatial Map|Topology Graph',
    'cells, vertices, edges',
    [labels.length, graph.vertices.length, graph.edges.length],
    [64, 2, 1],
  )
  const broken = structuredClone(archive)
  Object.values(broken.chunks)[0].length++
  assert.throws(() => a.unpack(broken), /corrupt/)
})

test('A08 / PH04 / signed rows, relative distance, constraints, history and telemetry', async (t) => {
  const check = results(t)
  const { bindings } = materialFixture()
  const plan = a.compile(a.request(a.contrast()))
  assert.ok(plan.ok)
  const [left, base, next] = await Promise.all(
    [bindings.reference, bindings.candidate, bindings.edited].map(async (b) => {
      const x = await a.execute(plan.value, b)
      assert.ok(x.ok)
      return a.unpack(a.pack(x.value)) as a.Descriptor
    }),
  )
  const rules = { contrast: { tolerance: 0.001 } }
  const prior = a.compare(left, base, rules)
  const result = a.compare(left, next, rules, prior)
  const query = {
    feature: 'contrast',
    region: bindings.reference.roi,
    scale: [2 / 128, 2 / 128] as const,
    channel: 'roughness',
  }
  const [before] = a.rows(prior, query).rows
  const [after] = a.rows(result, query).rows
  const gap = 0.001389804104017789
  check(
    'Feature Query|Difference Query|Region Query|Scale Query|Channel Query|Comparison Query|Reference-based|Comparison Functions',
    'normalized',
    [before.delta, before.distance, before.excess],
    [-gap, gap, gap - 0.001],
  )
  assert.equal(a.rows(result, { ...query, scale: [1, 1] }).rows.length, 0)
  check('History Query', 'normalized', [after.previousDistance, after.change! < 0], [gap, true])
  check(
    'Relative',
    'ratio',
    [a.compare(left, base, { contrast: { metric: 'relative' } }).rows[0].distance],
    [gap / 0.004960616429646847],
  )
  const distribution = (p: number[]): a.Descriptor => ({
    ...base,
    features: { hist: { ...base.features.contrast, distribution: p } },
  })
  check(
    'Distribution-based',
    'total variation',
    [a.compare(distribution([0, 1]), distribution([1, 0])).rows[0].distance],
    [1],
  )
  const doc = {
    schema: 'spatial-evaluation',
    version: 1,
    checks: [
      {
        id: 'A',
        from: 'base',
        reference: 'left',
        distance: 'absolute@1',
        max: 0.001,
        unit: 'normalized',
        required: true,
      },
      {
        id: 'B',
        from: 'base',
        reference: 'next',
        distance: 'absolute@1',
        max: 0.001,
        unit: 'normalized',
        required: true,
      },
      { id: 'size', from: 'cost', unit: 'B', max: 300, required: true },
    ],
    objective: [{ check: 'size', value: 'observed', weight: 1, scale: 300 }],
  }
  const data = {
    left: left.features.contrast,
    base: base.features.contrast,
    next: next.features.contrast,
  }
  const e = a.evaluate(doc, { ...data, cost: { unit: 'B', value: 150 } })
  check(
    'Multi-reference|Constraint-based|Cost Query|Cost-constrained|AI 관측, 평가식, 다목적 비용',
    'verdict, fraction',
    [...e.checks.map((c) => c.status), e.score, a.evaluate(doc, data).score],
    ['fail', 'pass', 'pass', 0.5, null],
  )
  const m = a.telemetry()
  try {
    m.publish(1, prior, 100, 4, () => {})
    m.publish(2, result, 200, 3, () => {})
    check(
      'Spatial Metrics|Metric Query|단일 평가 수치|반복 평가 추이|Metrics|Query|기존 Metrics 검토|기존 Query 검토|Metrics & Query Integration',
      'counts, bytes',
      [
        m.reader.read('ok') as number,
        m.reader.read('bytes') as number,
        a.rows(result).counts.ok,
        m.reader.tick,
      ],
      [1, 200, 1, 2],
    )
  } finally {
    m.dispose()
  }
})

// These assertions check saved measurements. Re-run the three producer commands for live acceptance.
const evidence = (name: string) =>
  JSON.parse(readFileSync('docs/features/spatial-analysis/evidence-03/' + name + '.json', 'utf8'))
test('A11 / independent replay receipt / source excluded', (t) => {
  const d = evidence('replay')
  assert.deepEqual(d.reads, ['declaration.json', 'cpu.js'])
  assert.deepEqual(d.lengths, [262144, 262144, 262144, 262144])
  results(t)(
    'Composable Learning',
    'bytes',
    [d.comparedBytes, d.actualMismatch, d.bytes.closureAndSettings < d.bytes.source],
    [1048576, 0, true],
  )
})
test('A20 / device receipts / whole, irregular, loss, revoked', (t) => {
  for (const backend of ['webgpu', 'webgl2']) {
    const d = evidence(backend),
      c = d.checks
    assert.ok(c.histograms.length)
    for (const h of c.histograms) {
      assert.equal(h.count, h.expected.count)
      assert.deepEqual(h.bins, h.expected.bins)
    }
    results(t)(
      'GPU Compute|기존 GPU Compute 검토|GPU Analysis Backend',
      'backend, bytes, counts',
      [
        d.backend,
        c.budget,
        c.stats.used,
        c.stats.earlyRelease,
        c.revokeDelta.publications,
        c.loss ?? c.strict,
      ],
      [backend, 'analysis.budget', 0, 0, 0, backend === 'webgpu' ? 'cpu-retry' : 'analysis.unsupported'],
    )
  }
})
test('A29 / browser receipt / shared selection and permission', (t) => {
  const d = evidence('editor')
  assert.ok(d.views.every((v: string[]) => v[1] === '2' && v[2] === '0,0,5,10'))
  assert.match(d.denial, /권한 없음/)
  assert.deepEqual(
    d.projections.map((x: { mode: string }) => x.mode),
    ['error', 'vector', 'contour', 'compare', 'spectrum', 'spectrum'],
  )
  results(t)(
    'Editor Analysis Workspace|히스토그램·스펙트럼·오차 지도·벡터·등고선·그래프·비교 뷰',
    'plots, bins, normalized²',
    [d.views.length, d.projections.at(-1).bins, d.projections.at(-1).total],
    [4, 64, 0.0525],
  )
})
