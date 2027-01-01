import assert from 'node:assert/strict'
import test from 'node:test'
import * as engine from 'everlight-engine'
import { math } from 'everlight-engine/observation/analysis'
import * as material from '@everlight/rendering/material'
import * as features from '@everlight/rendering/features'
function close(v: number | null, expected: number, tol = 1e-9) {
  assert.ok(v !== null && Math.abs(v - expected) <= tol, String(v) + ' vs ' + expected)
}
function plane(side: number, f: (x: number, y: number) => number, spacing = 1): math.Grid {
  return {
    width: side,
    height: side,
    values: Float64Array.from({ length: side ** 2 }, (_, i) => f(i % side, Math.floor(i / side))),
    spacing: [spacing, spacing],
  }
}
test('A12 / line, T and ring / length-preserving graph contraction and forks', () => {
  const line = plane(64, (x, y) => Number(y === 32 && x >= 20 && x <= 44), 1 / 64)
  const tee = plane(
    64,
    (x, y) => Number((y === 32 && x >= 24 && x <= 40) || (x === 32 && y >= 24 && y < 32)),
    1 / 64,
  )
  for (const g of [line, tee]) {
    assert.deepEqual(math.components(g, 0.5).sizes, [25])
    const graph = math.network(g, 0.5)
    assert.equal(graph.branches, g === line ? 0 : 1)
    close(graph.junctionDensity, g === line ? 0 : 1)
    assert.equal(graph.cycles, 0)
    assert.deepEqual(graph.paths, g === line ? [24 / 64] : [8 / 64, 8 / 64, 8 / 64])
    close(graph.length, 24 / 64)
  }
  const loop = plane(7, (x, y) => Number(Math.max(Math.abs(x - 3), Math.abs(y - 3)) === 2))
  const ring = math.network(loop, 0.5)
  assert.equal(ring.cycles, 1)
  assert.deepEqual(ring.paths, [16])
  const empty = plane(3, () => 0)
  assert.equal(math.network(empty, 0.5).length, 0)
  assert.throws(() => math.network({ ...empty, mask: new Uint8Array(9) }, 0.5), /incomplete/)
  const filled = plane(9, (x, y) => Number(x >= 2 && x <= 6 && y >= 1 && y <= 7))
  const thinned = math.skeletonize(filled, 0.5)
  assert.ok(thinned.reduce((a, b) => a + b, 0) < 35)
  assert.equal(math.components({ ...filled, values: thinned }, 1, { connectivity: 8 }).count, 1)
})
test('A12 / cross, point and diagonals / enumerate opening, closing, exposure and distances', () => {
  const point = plane(5, (x, y) => Number(x === 2 && y === 2))
  const grown = math.morphology(point, 'dilate')
  const cross = plane(5, (x, y) => Number(Math.abs(x - 2) + Math.abs(y - 2) <= 1))
  assert.deepEqual(grown.values, cross.values)
  assert.deepEqual(math.morphology(grown, 'erode').values, point.values)
  assert.deepEqual(math.morphology(point, 'close').values, point.values)
  assert.deepEqual(math.morphology(point, 'open').values, new Float64Array(25))
  assert.equal(Array.from(math.morphology(grown, 'boundary').values).filter(Boolean).length, 4)
  const diagonal = plane(3, (x, y) => Number(x === y && y < 2))
  assert.equal(math.components(diagonal, 0.5).count, 2)
  assert.equal(math.components(diagonal, 0.5, { connectivity: 8 }).count, 1)
  const shape = math.shapes(grown, 0.5)[0]
  assert.equal(shape.area, 5)
  assert.equal(shape.perimeter, 12)
  close(shape.compactness, (20 * Math.PI) / 144)
  close(shape.elongation, 1)
  assert.equal(math.shapes(point, 0.5)[0].elongation, null)
  const dist = math.distanceField({ ...point, spacing: [2, 3] }, 0.5)!
  close(dist.values[0], Math.hypot(4, 6))
  assert.equal(math.distanceField(point, 2), null)
})
test('A12 / physical derivatives / polynomial Hessian, axial symmetry and flat patches', () => {
  const g = plane(9, (x, y) => x * x + 3 * x * y - y * y, 0.5)
  const { xx, xy, yy } = math.hessian(g)
  assert.deepEqual([xx.values[40], xy.values[40], yy.values[40]], [8, 12, -8])
  assert.equal(xy.mask[0], 0)
  const axes = [plane(9, (x) => x), plane(9, (_, y) => y), plane(9, (x) => -x)]
  assert.deepEqual(
    axes.map((a) => math.structureTensor(a)!.orientation),
    [0, Math.PI / 2, 0],
  )
  close(math.structureTensor(axes[0])!.isotropy, 0)
  assert.equal(math.structureTensor(plane(9, () => 1))!.orientation, null)
  close(math.orientation([0, Math.PI]).coherence, 1)
  close(math.orientation([0, Math.PI / 2]).entropy, 1)
  assert.equal(math.orientation([0, Math.PI], undefined, 12, false).dominant, null)
  close(math.alignment(0, Math.PI), 1)
  close(math.alignment(0, Math.PI, false), -1)
})
test('A13 / shrinking the 56-cycle axis / binomial low pass and no invented high frequencies', () => {
  const g = plane(128, (x) => Math.cos((2 * Math.PI * 56 * x) / 128), 1 / 128)
  const { levels, residuals } = math.pyramid(g, 1, 'repeat')
  const taps = [1, 4, 6, 4, 1]
  const gain = taps.reduce((s, v, i) => s + v * Math.cos((2 * Math.PI * 56 * (i - 2)) / 128), 0) / 16
  assert.ok(gain < 0.01)
  const raw = plane(64, (x) => Math.cos((2 * Math.PI * 8 * x) / 64), 1 / 64)
  for (let i = 0; i < 4096; i++) {
    close(levels[1].values[i], gain * raw.values[i])
    close(residuals[0].values[(i % 64) * 2], (1 - gain) * raw.values[i])
  }
  const spectrum = math.spectrum(levels[1])
  assert.deepEqual(math.mode(spectrum, [56, 0]), { status: 'need', reason: 'resolution' })
  assert.equal(math.mode(math.spectrum(g), [56, 0]).status, 'measured')
  assert.ok(spectrum.variance < math.moments(raw).variance! / 100)
  const summary = math.scaleStatistics(levels, [1 / 64, 0])
  assert.deepEqual(
    summary.map((s) => s.statistics.mass),
    [16384, 16384],
  )
  assert.deepEqual(
    summary.map((s) => s.pairs.count),
    [126 * 128, 63 * 64],
  )
  assert.throws(
    () =>
      math.pyramid(
        plane(5, () => 0),
        1,
      ),
    /odd/,
  )
})
test('A13 / coarse structure / overlap, Haar energy, rectangular window and finite scaling range', () => {
  const block = plane(4, (x, y) => Number(x < 2 && y < 2))
  const coarse = plane(2, (x, y) => Number(x === 0 && y === 0))
  assert.deepEqual(math.scaleLinks([block, coarse], 1).links, [
    { level: 1, child: 0, parent: 0, overlap: 4 },
  ])
  close(
    math.boxDimension(
      plane(16, () => 1),
      0.5,
      [1, 2, 4, 8],
    ).dimension,
    2,
  )
  assert.equal(
    math.boxDimension(
      plane(4, () => 0),
      0.5,
      [1, 2],
    ).dimension,
    null,
  )
  close(math.regionalVariation(block, 2), 3 / 16)
  const a = math.haar({ width: 2, height: 2, values: [1, 2, 3, 4] })
  assert.deepEqual([a.low[0], a.x[0], a.y[0], a.xy[0]], [5, -1, -2, 0])
  assert.throws(() => math.haar(plane(5, () => 1)), /odd/)
  const f = math.spectrum(
    { width: 4, height: 8, values: Float64Array.from({ length: 32 }, (_, i) => i % 4) },
    'hann',
  )
  close(f.correction, ((2 * 0.75 ** 2) / 4) * ((3 * 7) / 8 / 8))
  assert.deepEqual([f.width, f.height], [4, 8])
  assert.throws(() => math.spectrum(coarse, 'hann'), /emptyWindow/)
})
test('A14 / sampled height / westward flow, unresolved outlets and previous relief', () => {
  for (const side of [10, 20]) {
    const sample = engine.sampleTerrainGrid((x) => x + 5, engine.analysisRegion(0, 0, 10), side)
    const actual = engine.analyzeTerrain(sample, 0)
    const g = plane(side, (x) => ((x + 0.5) * 10) / side, 10 / side)
    const study = math.relief(g)
    assert.deepEqual(sample.heights, Float32Array.from(g.values))
    for (let k = 0; k < side * side; k++) {
      close(study.slope[k], 45)
      close(study.aspect[k], 270)
      assert.equal(study.slope[k], actual.slope[k])
      assert.equal(study.downstream[k], actual.downstream[k])
    }
  }
  const g = plane(3, (x) => x),
    outlets = Uint8Array.from({ length: 9 }, (_, i) => Number(i !== 4))
  const routed = math.relief(g, { outlets, previous: plane(3, (x) => x + 2) })
  assert.equal(routed.downstream[4], 3)
  assert.equal(routed.basin[4], 3)
  assert.equal(routed.accumulation[3], 2)
  close(routed.curvature[4], 0)
  assert.equal(routed.curvatureMask[4], 1)
  const hole = math.relief({ ...g, mask: [1, 1, 1, 0, 1, 1, 1, 1, 1] }, { outlets })
  assert.equal(hole.valid[4], 0)
  assert.equal(hole.curvatureMask[4], 0)
  assert.equal(hole.basin[4], -1)
  close(routed.change![4], -2)
  assert.equal(math.relief(g).basin[4], -1)
  assert.equal(math.relief(plane(3, () => 0)).downstream[4], -1)
  assert.equal(math.relief(plane(3, (x, y) => (x - 1) ** 2 + y)).valley[4], 1)
  assert.equal(math.relief(plane(3, (x, y) => -((x - 1) ** 2) + y)).ridge[4], 1)
  assert.equal(
    math.relief(
      plane(3, (_, y) => y),
      { northY: 1 },
    ).aspect[4],
    180,
  )
})
test('A15 / 16 points / independent distance enumeration and rendering compatibility', () => {
  for (const step of [16, 2]) {
    const sites = Array.from({ length: 16 }, (_, i) => [
      8 + step * (i % 4),
      8 + step * Math.floor(i / 4),
    ])
    const g = plane(64, (x, y) => Number(sites.some(([u, v]) => u === x && v === y)), 1 / 64)
    const distances = math.distanceField(g, 1)!
    let sum = 0
    for (let k = 0; k < 4096; k++) {
      const direct = Math.min(
        ...sites.map(([u, v]) => Math.hypot(u - (k % 64), v - Math.floor(k / 64)) / 64),
      )
      close(distances.values[k], direct)
      sum += direct
    }
    close(sum / 4096, step === 16 ? 0.095922 : 0.495763, 5e-7)
    const raster = features.createRaster(
      { columns: 64, rows: 64, origin: [0, 0], spacing: 1 / 64 },
      Float32Array.from(g.values),
    )
    assert.deepEqual(
      material.processRaster(raster, [{ kind: 'distance', threshold: 1 }]).data,
      Float32Array.from(distances.values),
    )
  }
})
test('A15 / radius edges and overlapping projections / stable ties, occupancy, diversity and competition', () => {
  const sites: math.Site[] = [
    { id: 'a', position: [0, 0], value: 1, radius: 1, group: 'A', size: 2, age: 1 },
    { id: 'c', position: [1, 0], value: 0, radius: 1, group: 'B' },
    { id: 'b', position: [-1, 0], value: 0, radius: 1, group: 'B' },
  ]
  const report = math.neighbors(sites, 4, 1)
  assert.deepEqual(report, math.neighbors([...sites].reverse(), 4, 1))
  assert.deepEqual(
    math.nearestK(report.rows[0], 2).map((s) => s.id),
    ['b', 'c'],
  )
  assert.deepEqual(
    report.rows[0].within.map((s) => s.id),
    ['b', 'c'],
  )
  close(report.density, 0.75)
  close(report.ripleyK, 8 / 3)
  close(report.pairCorrelation, 8 / (3 * Math.PI))
  close(report.moransI, -1)
  close(report.diversity, Math.log2(3) - 2 / 3)
  close(report.contacts[0].overlap, (2 * Math.PI) / 3 - Math.sqrt(3) / 2)
  close(math.diskDensity(sites, [0, 0], 1), 3 / Math.PI)
  assert.deepEqual(report.clusters, { a: 3 })
  assert.equal(report.age[0], 1)
  assert.equal(report.size[0], 2)
  assert.equal(math.neighbors(sites, 4, 0.5).rows[0].within.length, 0)
  assert.throws(() => math.neighbors([...sites, sites[0]], 4, 1), /input/)
  const g = { width: 2, height: 1, values: [1, 0], weight: [1, 3] }
  const cover = math.coverage(
    g,
    [
      [1, 0],
      [1, 0],
    ],
    g,
  )
  assert.equal(cover.ratio, 0.25)
  close(cover.environment, 1)
})
test('A16 / wrap seam and local repetition / disconnect the first column', () => {
  const flat = plane(8, () => 0)
  const g = plane(8, (x) => Number(!x) * 0.25, 0.5)
  close(math.seam(flat).x.boundary, 0)
  close(math.seam(g).x.boundary, 0.25)
  close(math.seam(g).x.interior, 0.25 / 7)
  close(math.seam(g).x.gradient, 0.5)
  close(math.seam(g).x.ratio, 7)
  assert.deepEqual(math.periodicity(plane(16, (x) => x % 4, 0.25)), [1, null])
  assert.deepEqual(math.periodicity(plane(64, (x) => Number(x % 8 < 4), 1 / 64)), [0.125, null])
})
