import { analysisRegion, sampleTerrainGrid } from 'everlight-engine'
import {
  materialPattern,
  materialSpatialSource,
  type MaterialObservation,
} from '@everlight/rendering/material'
import { field } from 'everlight-engine/field'
import { analysis as observe, voxel } from '@everlight/rendering/representation'
import assert from 'node:assert/strict'
import { results } from '../coverage.js'
import test from 'node:test'
import * as a from 'everlight-engine/observation/analysis'
import { math as m, temporal as time } from 'everlight-engine/observation/analysis'
import { authorize, pin } from 'everlight-engine/observation'
import { createRaster } from '@everlight/rendering/features'
import { processRaster, materialPerception, materialLocalFeatures } from '@everlight/rendering/material'
import { checker } from '../appearance.js'

const row = (values: number[]): m.Grid => ({ width: values.length, height: 1, values })
const plane = (n: number, f: (x: number, y: number) => number, spacing: m.Point2 = [1, 1]): m.Grid => ({
  width: n,
  height: n,
  spacing,
  values: Float64Array.from({ length: n * n }, (_, k) => f(k % n, Math.floor(k / n))),
})
function read<T>(r: { ok: true; value: T } | { ok: false; error: unknown }) {
  assert(r.ok, JSON.stringify(r))
  return r.value
}
const h = a.input('h', { quantity: 'height', unit: 'm' })
function scalar(width: number, height: number, values: ArrayLike<number>, access?: a.Access) {
  return a.grid(
    { width, height, values, quantity: 'height', unit: 'm', role: 'elevation', boundary: 'valid' },
    access,
  )
}
test('A03 / 0,0,0,2 metres / condition selects only the second and last samples', (t) => {
  const check = results(t),
    g = row([0, 0, 0, 2])
  const all = m.moments(g)
  check(
    'mean|median|quantile|standardDeviation',
    'm',
    [all.mean, m.percentile(g, 0.5), m.percentile(g, 0.75), all.standardDeviation],
    [0.5, 0, 0.5, Math.sqrt(3) / 2],
  )
  check('variance', 'm²', [all.variance], [0.75])
  check('skewness|kurtosis', '1', [all.skewness, all.kurtosis], [2 / Math.sqrt(3), 7 / 3])
  const filtered = m.select(
    g,
    [
      [0, 0],
      [4, 1],
    ],
    row([0, 1, 0, 1]),
  )
  const { mass } = m.histogram(filtered, [0, 1, 2])
  check('histogram|conditionalDistribution|Conditional', 'samples', mass, [1, 1])
  check(
    'localStatistics|localVariance',
    'm²',
    [
      m.moments(g, [
        [2, 0],
        [4, 1],
      ]).variance,
      m.moments(filtered).variance,
    ],
    [1, 1],
  )
  check('entropy', 'bit', [m.entropy(mass), m.entropy([0, 0])], [1, null])
  const constant = m.moments(row([4, 4]))
  check('skewness|kurtosis', '1', [constant.skewness, constant.kurtosis], [null, null])
  assert.throws(
    () =>
      m.select(
        g,
        [
          [0, 0],
          [4, 1],
        ],
        row([0]),
      ),
    /alignment/,
  )
})
test('A04 / two unit-amplitude periods on eight metre-spaced samples / double the amplitude', (t) => {
  const check = results(t),
    values = [1, 0, -1, 0, 1, 0, -1, 0]
  const f = m.spectrum(row(values)),
    doubled = m.spectrum(row(values.map((v) => 2 * v)))
  const z = m.mode(f, [0.25, 0])
  assert.equal(z.status, 'measured')
  check('fft', 'm', [z.re, z.im], [4, 0])
  check(
    'powerSpectrum|radialSpectrum|directionalSpectrum|frequencyBands',
    'm²',
    [z.power, f.radial[1], f.directional[0], f.bands[4]],
    [0.25, 0.5, 0.5, 0.5],
  )
  check(
    'dominantFrequency',
    'cycle/m',
    f.peaks.flatMap((p) => [...p]),
    [0.25, 0, -0.25, 0],
  )
  check('spectralAnisotropy|spectralEntropy', '1, bit', [f.anisotropy, f.entropy], [1, 1])
  check(
    'spectralDistance',
    'm², 1',
    [m.spectralDistance(f, doubled).absolute, m.spectralDistance(f, doubled).relative],
    [1.5, 3],
  )
  // The three octave sums are 1/2, 1/2 and 1/4; dividing by 2, 4 and 1 modes gives symmetric endpoint powers.
  const mixture = values.map((x, i) => x + Math.cos((i * Math.PI) / 4) + 0.5 * (-1) ** i)
  check('spectralSlope', '1', [m.spectrum(row(mixture)).slope, m.spectrum(row([2, 2])).slope], [0, null])
  assert.throws(() => m.spectralDistance(f, m.spectrum({ ...row(values), spacing: [2, 1] })), /support/)
})
test('A05 / paired stripes and parabolic elevation / reverse one channel, mask the north sample', (t) => {
  const check = results(t),
    g = row([0, 1, 0, 1]),
    b = row([1, 0, 1, 0]),
    shift = [1, 0] as const
  const p = m.pairs(g, g, shift, 'repeat'),
    opposite = m.pairs(g, b)
  check(
    'autocorrelation|crossCorrelation|colorCorrelation|Spatial Correlation',
    '1',
    [p.correlation, opposite.correlation, m.pairs(g, g).correlation],
    [-1, -1, 1],
  )
  check(
    'covariance|spatialCovariance|variogram',
    'm²',
    [opposite.covariance, p.covariance, p.variogram],
    [-0.25, -0.25, 0.5],
  )
  const edges = [0, 0.5, 1]
  check(
    'jointDistribution|coOccurrence',
    'samples',
    m.joint(g, g, shift, 'repeat', edges, edges).mass,
    [0, 2, 2, 0],
  )
  check(
    'correlationLength',
    'm',
    [m.correlationLength(g, [shift]).value, m.correlationLength(g, [[2, 0]]).lowerBound],
    [(1 - Math.exp(-1)) / 2, 2],
  )
  const positive = m.pearson(g.values, g.values, 4),
    negative = m.pearson(g.values, b.values, 4)
  check(
    'correlationDistance',
    '1',
    [m.correlationDistance(positive, negative), m.correlationDistance(negative, negative)],
    [2, 0],
  )
  // h = x² + 2y² + 3x + 4y in metres, dx=2 and dy=3.
  const field = plane(
    3,
    (u, v) => {
      const x = 2 * (u - 1),
        y = 3 * (v - 1)
      return x * x + 2 * y * y + 3 * x + 4 * y
    },
    [2, 3],
  )
  const d = m.gradient(field)
  check(
    'gradient|gradientMagnitude|Gradient Analysis',
    'm/m',
    [d.x.values[4], d.y.values[4], d.magnitude.values[4]],
    [3, 4, 5],
  )
  check('laplacian', '1/m', [d.laplacian.values[4]], [6])
  check('gradientDistribution', 'samples', m.histogram(d.magnitude, [0, 4, 5]).mass, [0, 1])
  const missing = m.gradient({ ...field, mask: [1, 0, 1, 1, 1, 1, 1, 1, 1] })
  assert.equal(missing.laplacian.mask[4], 0)
  assert.equal(missing.x.mask[4], 1)
  assert.throws(() => m.pairs(g, b, [0.5, 0]), /interpolation/)
})
test('A08 / two metre-valued profiles / translate by one metre then remove the reference denominator', async (t) => {
  const check = results(t)
  const plan = read(
    a.compile(a.request(a.profile({ height: a.moments(h), bins: a.histogram(h, [0, 0.5, 1.5, 2]) }))),
  )
  const run = async (x: number) => read(await a.execute(plan, { h: scalar(2, 1, [x, x]) }))
  const one = await run(1),
    two = await run(2)
  const distance = (metric: 'absolute' | 'relative') =>
    a.compare(one, two, { height: { metric } }).rows.find((r) => r.feature === 'height')!
  check('absoluteDistance', 'm', [distance('absolute').unit, distance('absolute').distance], ['m', 1])
  check(
    'relativeDistance',
    '1',
    [
      distance('relative').distance,
      a
        .compare(await run(0), one, { height: { metric: 'relative' } })
        .rows.find((r) => r.feature === 'height')!.reason ?? null,
    ],
    [1, 'zeroReference'],
  )
  const vectors = m.vectorDistance([3, 0], [0, 4])
  check(
    'euclideanDistance|cosineDistance',
    'm, 1',
    [vectors.euclidean, vectors.cosine, m.vectorDistance([0], [1]).cosine],
    [5, 1, null],
  )
  const measures = m.distributionDistance([1, 0], [0, 1], [1, 4])!
  check(
    'wassersteinDistance|jensenShannonDistance|histogramIntersection',
    'm, 1, 1',
    [measures.wasserstein, measures.jensenShannon, measures.intersection],
    [3, 1, 0],
  )
  assert.equal(m.distributionDistance([0, 0], [1, 1]), null)
  assert.throws(() => m.distributionDistance([1], [1, 1]), /support/)
})
test('A12 / 3×3 quarter-metre grid / distanceTransform reuses distanceField and the same tie rule', (t) => {
  const check = results(t)
  const g = plane(3, (x, y) => Number(y === 0 && x !== 1), [0.25, 0.25])
  const r = createRaster(
    { columns: 3, rows: 3, origin: [0, 0], spacing: 0.25 },
    Float32Array.from(g.values),
  )
  for (const repeat of [true, false]) {
    const f = m.distanceField(g, 1, repeat)!
    const options = { edge: repeat ? ('repeat' as const) : ('clamp' as const) }
    const raster = processRaster(r, [{ kind: 'distance', threshold: 1 }], options)
    const nearest = processRaster(r, [{ kind: 'nearest', threshold: 1 }], options)
    const y = repeat ? 1 : 2
    check('distanceField|distanceTransform', 'm', Array.from(f.values), [
      0,
      0.25,
      0,
      0.25,
      Math.SQRT2 / 4,
      0.25,
      y / 4,
      Math.hypot(1, y) / 4,
      y / 4,
    ])
    assert.deepEqual(raster.data, Float32Array.from(f.values))
    assert.deepEqual(
      nearest.data,
      Float32Array.from(f.keys, (i) => i + 1),
    )
    assert.equal(f.keys[7], 0)
  }
  assert.equal(m.distanceField(g, 2), null)
  assert.throws(() => processRaster(r, [{ kind: 'distance', threshold: 2 }]))
})
test('A12 / three identical tensor declarations / share one orientation plan, preserve undefined on a flat input', async (t) => {
  const check = results(t)
  const p = a.profile({ index: a.orientation(h), shape: a.orientation(h), direction: a.orientation(h) })
  const plan = read(a.compile(a.request(p)))
  assert.equal(plan.nodes.length, 1)
  assert.deepEqual(plan.nodes[0].from, ['h'])
  assert.equal(plan.nodes[0].use, 'orientation@1')
  const trace: a.Trace[] = []
  for (const flat of [false, true]) {
    const g = plane(5, (x, y) => (flat ? 1 : (x - 2) ** 2 + 2 * (y - 2) ** 2))
    const { features } = read(
      await a.execute(plan, { h: scalar(5, 5, g.values) }, { trace: (v) => trace.push(v) }),
    )
    assert.deepEqual(features.index, features.shape)
    assert.deepEqual(features.direction, features.shape)
    assert.equal(trace.at(-1)!.nodes.length, 1)
    assert.equal(trace.at(-1)!.hits, 2)
    if (flat) {
      assert.equal(features.index.reason, 'constant')
      assert.equal(m.structureTensor(g)?.isotropy, null)
    } else {
      // 3×3 interior. Mean squared derivatives = 8/3 and 32/3. Mixed product vanishes.
      const d = features.index.details as NonNullable<ReturnType<typeof m.structureTensor>>
      check(
        'structureTensor|anisotropy|isotropy',
        '1',
        [features.index.unit, d.xx, d.yy, d.xy, d.anisotropy, d.isotropy],
        ['normalized', 8 / 3, 32 / 3, 0, 0.6, 0.4],
      )
      assert.equal(d.isotropy, 1 - features.index.value!)
      check('edgeOrientation', 'radian', [d.orientation], [Math.PI / 2])
      const dd = m.hessian(g)
      check('hessian', '1/m', [dd.xx.values[12], dd.yy.values[12], dd.xy.values[12]], [2, 4, 0])
    }
  }
  const axis = m.orientation([0, Math.PI], [1, 1], 4)
  check('orientationDistribution', 'samples', axis.mass, [2, 0, 0, 0])
  check(
    'dominantOrientation|directionalCoherence|orientationEntropy|alignment',
    'rad, 1, bit, 1',
    [axis.dominant, axis.coherence, axis.entropy, m.alignment(0, Math.PI)],
    [0, 1, 0, 1],
  )
  assert.equal(m.orientation([0, Math.PI], undefined, 4, false).dominant, null)
})
test('A06 / one contour exactly at threshold / turn the equality and valid mask independently', (t) => {
  const check = results(t),
    g = row([1, 0, 1, 0, 1])
  check('threshold', 'binary', Array.from(m.threshold(g, 1)), [1, 0, 1, 0, 1])
  check(
    'connectedComponents',
    'count',
    [m.components(g, 1).count, m.components(g, 1, { repeat: true }).count, m.components(g, 1.01).count],
    [3, 2, 0],
  )
  assert.deepEqual(m.components({ ...g, mask: [1, 1, 0, 1, 1] }, 1).ids, [0, 4])
  assert.throws(() => m.threshold(g, Infinity), /cut/)
})
test('A12 / cross and its missing arm / enumerate shape and graph measurements', (t) => {
  const check = results(t)
  const g = plane(7, (x, y) => Number(x === 3 && y === 3), [2, 2])
  const cross = m.morphology(g, 'dilate')
  const sum = (p: m.Grid) => Array.from(p.values).reduce((x, y) => x + y, 0)
  check(
    'erosion|dilation|opening|closing|boundary|Morphological Analysis',
    'samples',
    [
      sum(m.morphology(cross, 'erode')),
      sum(cross),
      sum(m.morphology(g, 'open')),
      sum(m.morphology(g, 'close')),
      sum(m.morphology(cross, 'boundary')),
    ],
    [1, 5, 0, 1, 4],
  )
  const shape = m.shapes(cross, 1)[0]
  check(
    'shapeDistribution|compactness|elongation',
    'm², m, 1, 1',
    [shape.area, shape.perimeter, shape.compactness, shape.elongation],
    [20, 24, (80 * Math.PI) / 24 ** 2, 1],
  )
  const tee = plane(
    7,
    (x, y) => Number((y === 3 && x > 0 && x < 6) || (x === 3 && y >= 1 && y <= 3)),
    [2, 2],
  )
  const net = m.network(tee, 1)
  check(
    'componentDistribution|connectivity|skeletonize|branchDistribution|cycleDetection',
    'count',
    [
      m.components(tee, 1).sizes[0],
      net.vertices.length,
      Array.from(net.skeleton).filter(Boolean).length,
      net.branches,
      net.cycles,
    ],
    [7, 4, 7, 1, 0],
  )
  check('junctionDensity', '1/m²', [net.junctionDensity], [1 / 196])
  check('pathLengthDistribution', 'm', net.paths, [4, 4, 4])
  assert.equal(
    m.network(
      plane(7, (_, y) => Number(y === 3)),
      1,
    ).branches,
    0,
  )
  assert.equal(m.shapes(g, 1)[0].elongation, null)
})
test('A13 / uniform plane at two scales / introduce a split and a diagonal Haar detail', (t) => {
  const check = results(t),
    base = plane(4, () => 5)
  const { levels, residuals } = m.pyramid(base, 1)
  const stats = m.scaleStatistics(levels, [2, 0])
  check(
    'scaleSpace|pyramid|gaussianPyramid|laplacianPyramid|Multi-scale Analysis',
    'm',
    [levels[1].spacing![0], levels[1].values[0], sumAbs(residuals[0])],
    [2, 5, 0],
  )
  function sumAbs(g: m.Grid) {
    return Array.from(g.values).reduce((sum, x) => sum + Math.abs(x), 0)
  }
  const wave = plane(4, (x) => x),
    coarse = plane(2, (x) => 2 * x, [2, 2])
  const pairs = m.scaleStatistics([wave, coarse], [2, 0])
  check(
    'multiScaleStatistics|multiScaleCorrelation|Multi-scale',
    'm², 1',
    [
      pairs[0].statistics.variance,
      pairs[0].pairs.correlation,
      pairs[1].pairs.correlation,
      stats[0].pairs.correlation,
    ],
    [1.25, 1, null, null],
  )
  const split = plane(4, (x) => Number(x === 0 || x === 3))
  const branches = m.scaleLinks([split, plane(2, () => 1, [2, 2])], 1)
  check(
    'scaleDistribution|scalePersistence',
    'cells',
    [...branches.sizes.flat(), ...branches.links.map((x) => x.overlap)],
    [4, 4, 4, 4, 4],
  )
  const haar = m.haar(plane(2, (x, y) => Number(x === y)))
  check('wavelet', 'm', [haar.low[0], haar.x[0], haar.y[0], haar.xy[0]], [1, 0, 0, 1])
  check(
    'fractalDimension|stationarity',
    '1, m²',
    [
      m.boxDimension(
        plane(8, (x) => Number(x === 0)),
        1,
        [1, 2, 4],
      ).dimension,
      m.regionalVariation(wave, 2),
      m.regionalVariation(base, 2),
    ],
    [1, 1, 0],
  )
  assert.throws(() => m.haar(plane(3, () => 1)), /odd/)
  assert.throws(() => m.scaleLinks([coarse, wave], 1), /shape/)
})
test('A14 / two metre spacing / lower the east and west edges of the ridge equally', (t) => {
  const check = results(t)
  const g = plane(3, (x) => -((x - 1) ** 2), [2, 2])
  const { curvature, curvatureMask, downstream, roughness, ruggedness } = m.relief(g)
  check('curvature|surfaceCurvature', '1/m', [curvature[4]], [-0.25])
  check(
    'Terrain Roughness|Terrain Ruggedness',
    'm',
    [roughness[4], ruggedness[4]],
    [Math.sqrt(3) / 4, Math.sqrt(6)],
  )
  assert.equal(downstream[4], 3)
  assert.equal(curvatureMask[0], 0)
  assert.equal(m.relief(plane(3, () => 1)).downstream[4], -1)
})
test('A15 / two sites on the radius / move the cutoff strictly inside the shell', (t) => {
  const check = results(t)
  const sites: m.Site[] = [
    { id: 'a', position: [0, 0], value: 0 },
    { id: 'b', position: [2, 0], value: 1 },
  ]
  const g = m.neighbors(sites, 8, 2),
    local = g.rows[0]
  check(
    'density|spatialDensity|localDensity|kernelDensity',
    '1/m²',
    [g.density, local.localDensity, m.diskDensity(sites, [1, 0], 1)],
    [0.25, 1 / (4 * Math.PI), 2 / Math.PI],
  )
  check(
    'nearestNeighbor|kNearestNeighbors|radiusNeighbors',
    'm',
    [local.nearest!.distance, m.nearestK(local, 1)[0].distance, local.within[0].distance],
    [2, 2, 2],
  )
  check(
    'pairCorrelation|moransI|ripleyK',
    '1,1,m²',
    [g.pairCorrelation, g.moransI, g.ripleyK],
    [2 / Math.PI, -1, 8],
  )
  check(
    'neighborDistribution|clusterDistribution',
    'count',
    [...g.neighborCounts, ...Object.values(g.clusters)],
    [1, 1, 2],
  )
  const under = m.neighbors(sites, 8, 1.99)
  assert.equal(under.moransI, null)
  assert.equal(under.ripleyK, 0)
  assert.deepEqual(under.neighborCounts, [0, 0])
  const cover = m.coverage(row([1, 0, 0, 0]), [
    [1, 0, 0, 0],
    [1, 0, 0, 0],
  ])
  check('coverage', '1', [cover.ratio], [0.25])
  assert.throws(() => m.coverage(row([1]), [[2]]), /binary/)
})

test('A02 / native source and a single serialized input / retain data and source stamp across aliases', async (t) => {
  const check = results(t),
    boxes: unknown[] = []
  const source = scalar(2, 2, [1, 3, 5, 7], { onRead: (region) => boxes.push(region) })
  const plan = read(a.compile(a.request(a.profile({ raw: a.moments(h), again: a.moments(h) }))))
  const d = read(await a.execute(plan, { h: source }))
  assert.deepEqual(d.context.h.stamp, source.stamp)
  assert.deepEqual(d.features.raw, d.features.again)
  assert.deepEqual(boxes, [
    [
      [0, 0],
      [2, 2],
    ],
  ])
  check('Spatial Data', 'm', [d.features.raw.unit, d.features.raw.value!, d.features.raw.n], ['m', 4, 4])
  const lease = source.pin()
  lease.release()
  assert.throws(
    () =>
      lease.read([
        [0, 0],
        [2, 2],
      ]),
    /authority/,
  )
})
test('A19 / four binary samples / unsupported placements fail before CPU acquisition', async (t) => {
  const check = results(t)
  for (const executor of ['simd', 'wasm', 'remote'] as const) {
    assert.throws(() => a.batch.prepare({ executor, byteLimit: 1024 }), /unsupported/)
    assert.throws(() => a.batch.bytes(4, executor), /unsupported/)
  }
  const queue = a.batch.prepare({ executor: 'cpu', byteLimit: 1024 })
  let released = 0
  try {
    const [out] = await queue.run([
      {
        id: 'tile',
        length: 4,
        revision: 2,
        acquire: () => ({
          revision: 2,
          values: Uint32Array.of(1, 1, 0, 1),
          check() {},
          release() {
            released++
          },
        }),
      },
    ])
    const hit = read(out.result)
    check(
      'SIMD / WASM|Remote Execution',
      'CPU fallback only',
      [hit.executor, ...hit.bins, released],
      ['cpu', 1, 3, 1],
    )
  } finally {
    await queue.close()
  }
})
test('A21 / right tetrahedron / remove the oblique face', (t) => {
  const check = results(t)
  const positions = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  const corners = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]
  const closed = a.domains.surface({ key: 'solid', positions, corners }, { unit: 'm' })
  const open = a.domains.surface({ key: 'open', positions, corners: corners.slice(0, 9) }, { unit: 'm' })
  check(
    'surfaceArea|volume',
    'm², m³',
    [closed.area, closed.volume, open.area, open.volume],
    [(3 + Math.sqrt(3)) / 2, 1 / 6, 1.5, null],
  )
  assert.equal(closed.unit, 'm')
  assert.equal(closed.complexity.edges, 6)
})
test('A22 / velocity components 2x,3y,4z / missing cell and incomplete voxel support', (t) => {
  const check = results(t)
  function axis(k: number, factor: number) {
    return field.scalar({
      space: 'lab',
      origin: [0, 0, 0],
      step: [2, 2, 2],
      size: [3, 3, 3],
      unit: 'm/s',
      values: Array.from({ length: 27 }, (_, i) => 2 * factor * (Math.floor(i / 3 ** k) % 3)),
    })
  }
  const flow = field.vector(axis(0, 2), axis(1, 3), axis(2, 4))
  const sample = a.domains.vectorSample(flow, [1, 1, 1])!
  check(
    'jacobian|divergence|curl',
    '1/s',
    [sample.unit, ...sample.jacobian.flat(), sample.divergence, ...sample.curl],
    ['m/s/m', 2, 0, 0, 0, 3, 0, 0, 0, 4, 9, 0, 0, 0],
  )
  assert.equal(a.domains.vectorSample(flow, [1, 1, 1], new Uint8Array(27)), null)
  const unknown = observe.volume(
    voxel.block({ size: [1, 1, 1], cellM: 1, origin: [0, 0, 0], states: [voxel.unknown] }),
  )
  check('occupancy', '1', [unknown.knownFraction, ...unknown.bounds], [null, 0, 1])
  const solid = observe.volume(
    voxel.block({ size: [2, 1, 1], cellM: 2, origin: [0, 0, 0], density: [0, 4] }),
  )
  check(
    'Density Distribution|Field Continuity|Boundary Complexity',
    'density, density/m, m²',
    [solid.density!.mean, solid.meanJump, solid.boundaryArea],
    [2, 2, 4],
  )
})
test('A24 / antiphase tracks sampled at 4 Hz / withhold the last tick and reassign a generation', (t) => {
  const check = results(t)
  const clock = {
    scope: 'lab',
    generation: 3,
    producerClock: 'scan',
    frameOfReference: 'm',
    originRevision: 0,
    first: 0,
    end: 4,
    startSeconds: 0,
    hz: 4,
    committedThrough: 3,
  }
  const grant = authorize({
    id: 'track',
    scope: clock.scope,
    generation: 3,
    span: [0, 4],
    fields: ['x', 'y'],
  })
  const samples = [1, 0, 1, 0].map((x, at) =>
    read(pin({ ...clock, source: 'take', at, revision: 4, values: { x, y: 1 - x } }, grant)),
  )
  const track = { samples, clock, field: 'x', unit: 'm', continuous: true }
  const times = [0, 0.25, 0.5, 0.75]
  function values(field: string) {
    return times.map((s) => {
      const pt = time.at({ ...track, field }, s)
      assert.equal(pt.state, 'ok')
      return pt.value
    })
  }
  try {
    const x = values('x'),
      y = values('y')
    const moments = m.moments(row(x))
    check(
      'temporalCorrelation|temporalVariance|stability',
      '1, m², m',
      [m.pairs(row(x), row(x), [1, 0]).correlation, moments.variance, moments.standardDeviation],
      [-1, 0.25, 0.5],
    )
    const speeds = times.slice(1).map((s, i) => {
      const v = time.change(track, times[i], s)
      assert.equal(v.state, 'ok')
      assert.equal(v.unit, 'm/s')
      return v.value
    })
    check(
      'changeRate|motionDistribution',
      'm/s, samples',
      [...speeds, ...m.histogram(row(speeds), [-5, 0, 5]).mass],
      [-4, 4, -4, 2, 1],
    )
    const paths = time.trajectories(
      times.map((time, i) => ({ id: 'a', generation: Number(i === 3), time })),
    )
    check(
      'trajectoryDistribution|persistence',
      's',
      paths.map((path) => path.at(-1)!.time - path[0].time),
      [0.5, 0],
    )
    const e = time.events(
      { ...clock, committedThrough: 1 },
      [
        { id: 'a', tick: 1 },
        { id: 'b', tick: 2 },
      ],
      [0, 1],
    )
    check('eventDensity', '1/s, s', [e.count / e.exposure, e.missing], [2, 0.5])
    // Time in columns (seconds), two sites in rows (metres). The centred checker is one joint Nyquist mode.
    const spectrum = m.spectrum({ width: 4, height: 2, values: [...x, ...y], spacing: [0.25, 1] })
    const f = m.mode(spectrum, [2, 0.5])
    assert.equal(f.status, 'measured')
    check('spatiotemporalSpectrum', 'm²', [f.power, time.power(track).power[2]], [0.25, 0.25])
    const short = { ...track, clock: { ...clock, committedThrough: 2 } }
    assert.equal(time.change(short, 0.5, 0.75).state, 'unavailable')
    assert.throws(() => time.power(short), /fourier.length/)
  } finally {
    for (const s of samples) s.release()
    grant.revoke()
  }
})
test('A25 / exchange the two half-planes / keep feature evidence separate from unprovided attention and preference models', (t) => {
  const check = results(t)
  const x = checker(),
    y = checker(true)
  const p = materialPerception(x, y)
  assert.equal(p.state, 'ok')
  assert.deepEqual(p.saliency, { state: 'need', reason: 'attentionModel' })
  assert.deepEqual(p.perceptualDistance, { state: 'need', reason: 'perceptualModel' })
  check(
    'Saliency|perceptualDistance',
    'model evidence',
    [p.saliency.reason, p.perceptualDistance.reason],
    ['attentionModel', 'perceptualModel'],
  )
  const first = p.scales.find((s) => s.size === 16)!
  const local = materialLocalFeatures(x, y)
  assert.equal(local.state, 'ok')
  // The reference is constant along y. Summing the 11 horizontal Gaussian weights gives
  // a Bernoulli mean p for each window. The candidate is exactly 1-X, so cov = -p(1-p).
  const w = Array.from({ length: 11 }, (_, i) => Math.exp(-((i - 5) ** 2) / 4.5))
  const total = w.reduce((a, b) => a + b)
  let score = 0
  for (let start = 0; start < 22; start++) {
    const p = w.reduce((a, v, i) => a + (start + i >= 16 ? v : 0), 0) / total
    const v = p * (1 - p)
    score += (((2 * v + 0.0001) / (1 - 2 * v + 0.0001)) * ((0.0009 - 2 * v) / (0.0009 + 2 * v))) / 22
  }
  check(
    'structuralSimilarity|gramMatrix|featureDistance|patchDistribution',
    '11×11 Gaussian / 8×8 patch, normalized',
    [
      local.ssim.size,
      local.ssim.sigma,
      local.ssim.count,
      local.ssim.value,
      local.patches.size,
      local.patches.count,
      local.patches.gram.reference[0][0],
      local.patches.featureDistance,
      ...local.patches.patchDistance,
    ],
    [11, 1.5, 484, score, 8, 16, 0.5, 0, 0, 0],
  )
  check(
    'structuralSimilarity|gramMatrix|featureDistance|patchDistribution',
    '16×16 patch, normalized',
    [first.ssim, first.gram.reference[0][0], first.featureDistance, ...first.patchDistance],
    [0.0001 / 1.0001, 0.5, 0, 0, 0, 0],
  )
  assert.equal(materialPerception(x, { ...y, light: 'hdri' }).state, 'need')
})
test('A26 / unit square ring / decline unsupported complexes and compare with a solid', (t) => {
  const check = results(t)
  const ring = plane(3, (x, y) => Number(x !== 1 || y !== 1))
  const hole = m.topology(ring),
    filled = m.topology(plane(3, () => 1))
  assert.equal(hole.state, 'ok')
  assert.equal(filled.state, 'ok')
  const life = hole.holes[0]
  check(
    'bettiNumbers|eulerCharacteristic|persistentHomology',
    'count, count, count, level',
    [hole.curve[0].components, hole.curve[0].holes, hole.curve[0].euler, life.birth - life.death!],
    [1, 1, 0, 1],
  )
  check('topologicalDistance', 'level', [m.topologicalDistance(hole, filled).total], [1])
  assert.deepEqual(m.topology(ring, { complex: 'general' }), {
    state: 'unsupported',
    reason: 'planarGrid',
  })
  assert.deepEqual(m.topology(ring, { dimension: 3 }), { state: 'unsupported', reason: 'planarGrid' })
})
// Unknown calls are rejected by the existing strict profile schema; this is not a new call registry.
for (const [id, feature, call] of [
  ['A01', '신규 패키지 일괄 분리', 'package'],
  ['A11', '별도 자동 학습·그래프 생성기', 'train'],
  ['A28', 'Level Balance', 'levelBalance'],
] as const) {
  test(id + ' / supported scalar profile / reject a non-observation request for ' + call, (t) => {
    const check = results(t)
    const req = a.request(a.profile({ mean: a.moments(h) }))
    assert(a.compile(req).ok)
    const foreign = structuredClone(req)
    Object.assign(foreign.profile.nodes[0], { use: call + '@1' })
    const result = a.compile(foreign)
    assert(!result.ok)
    check(feature, 'compile policy', [result.error.code], ['schema.invalid'])
    if (id === 'A28') {
      check(feature, 'regional disparity only', [a.gameplay.disparity(3, 1)], [0.5])
      assert.equal(a.gameplay.disparity(1, null), null)
    }
  })
}

test('A14 / sampled metre ramp / reverse the north-south cross section and remove outlets', (t) => {
  const check = results(t)
  const terrain = sampleTerrainGrid((x) => x + 1, analysisRegion(0, 0, 3), 3)
  const g = { ...plane(3, () => 0), values: terrain.heights }
  const outlets = Uint8Array.from({ length: 9 }, (_, i) => Number(i !== 4))
  const r = m.relief(g, { outlets, previous: plane(3, (x) => x + 0.25) })
  check(
    'Procedural Landscape|Terrain Analysis|Elevation Distribution',
    'samples across metre bins',
    m.histogram(g, [0, 0.5, 1.5, 2]).mass,
    [3, 3, 3],
  )
  check(
    'Slope Distribution|Aspect Distribution',
    'degrees',
    [...r.slope, ...r.aspect],
    [...Array(9).fill(45), ...Array(9).fill(270)],
  )
  check(
    'Drainage Network|Watershed|Erosion Pattern',
    'destination ID, basin ID, m², m',
    [r.downstream[4], r.basin[4], r.accumulation[3], r.change![4]],
    [3, 3, 2, -0.25],
  )
  const ridge = m.relief(plane(3, (x, y) => x - (y - 1) ** 2)),
    valley = m.relief(plane(3, (x, y) => x + (y - 1) ** 2))
  check(
    'Ridge Distribution|Valley Distribution',
    'binary transverse curvature sign',
    [ridge.ridge[4], ridge.valley[4], valley.ridge[4], valley.valley[4]],
    [1, 0, 0, 1],
  )
  assert.equal(m.relief(g).basin[4], -1)
  assert.equal(m.relief(g).change, null)
})
test('A15 / overlapping point cloud attributes / reverse input order and invert the environment', (t) => {
  const check = results(t)
  const sites: m.Site[] = [
    { id: 'a', position: [0, 0], group: 'oak', age: 3, size: 2, radius: 1 },
    { id: 'b', position: [0, 0], group: 'oak', age: 1, size: 1, radius: 1 },
    { id: 'c', position: [3, 0], group: 'pine', age: 2, size: 1, radius: 1 },
  ]
  const n = m.neighbors(sites, 8, 2)
  assert.deepEqual(m.neighbors([...sites].reverse(), 8, 2), n)
  check(
    'Point Set|Point Cloud|Density & Neighborhood|Vegetation Density',
    '1/m², m',
    [n.density, ...n.rows.map((r) => r.nearest!.distance)],
    [3 / 8, 0, 0, 3],
  )
  check(
    'Species Distribution|Cluster Distribution',
    'trees',
    [n.counts.oak, n.counts.pine, n.clusters.a, n.clusters.c],
    [2, 1, 2, 1],
  )
  check('Size Distribution|Age Distribution', 'm, years', [...n.size, ...n.age], [2, 1, 1, 3, 1, 2])
  check(
    'Vegetation Analysis|Biodiversity|Spatial Competition',
    'bit, m²',
    [n.diversity, n.contacts[0].overlap],
    [Math.log2(3) - 2 / 3, Math.PI],
  )
  const cover = row([1, 0, 0, 0]),
    masks = [cover.values, cover.values]
  const same = m.coverage(cover, masks, cover),
    opposite = m.coverage(cover, masks, row([0, 1, 1, 1]))
  check(
    'Canopy Coverage|Environmental Correlation',
    '1',
    [same.ratio, same.environment, opposite.environment],
    [0.25, 1, -1],
  )
  assert.equal(m.neighbors([{ id: 'unknown', position: [0, 0] }], 8, 2).diversity, null)
  assert.throws(() => m.neighbors([...sites, sites[0]], 8, 2), /input/)
})
test('A16 / registered 0.5 m PBR cells / slope, variogram, metallic mass and physical pattern support', async (t) => {
  const check = results(t)
  const line = plane(8, (x, y) => Number(y === 3 && x >= 1 && x <= 5))
  const tile: MaterialObservation = {
    boundary: 'valid',
    commit: 'strip',
    datum: 'base',
    samples: {
      width: 8,
      height: 8,
      extentM: [4, 4],
      heightM: plane(8, (x) => x / 2).values,
      metallic: plane(8, (x) => Number(x >= 4)).values,
      roughness: line.values,
    },
  }
  const height = materialSpatialSource(tile, 'height'),
    metal = materialSpatialSource(tile, 'metallic'),
    rough = materialSpatialSource(tile, 'roughness')
  assert(height.state === 'ok' && metal.state === 'ok' && rough.state === 'ok')
  const slope = materialPattern(height.source, { kind: 'slope', edges: [0, 0.5, 1] })
  const change = materialPattern(height.source, { kind: 'variation', offsetM: [0.5, 0] })
  assert(
    slope.state === 'ok' &&
      slope.kind === 'slope' &&
      change.state === 'ok' &&
      change.kind === 'variation',
  )
  check(
    'slopeDistribution|surfaceVariation',
    'm² (mass), m² (semivariance), pairs',
    [...slope.areaM2.mass, change.variogram, change.count],
    [0, 9, 0.125, 56],
  )
  const channel = a.input('metal', { quantity: 'ratio', unit: 'normalized' })
  const plan = read(a.compile(a.request(a.profile({ mass: a.histogram(channel, [0, 0.5, 1]) }))))
  const { features } = read(await a.execute(plan, { metal: metal.source }))
  check(
    'metallicDistribution|PBR Channel Analysis',
    'm² per normalized bin',
    [features.mass.unit, ...features.mass.distribution!],
    ['normalized', 8, 8],
  )
  const grain = materialPattern(rough.source, { kind: 'grains', connectivity: 4, threshold: 0.5 })
  const crack = materialPattern(rough.source, { kind: 'cracks', threshold: 0.5 })
  assert(
    grain.state === 'ok' && grain.kind === 'grains' && crack.state === 'ok' && crack.kind === 'cracks',
  )
  check(
    'Grain Distribution|Crack Topology',
    'm², m, count',
    [...grain.areaM2, crack.lengthM, crack.cycles, crack.branches],
    [1.25, 2, 0, 0],
  )
  const periodic = materialSpatialSource(
    {
      ...tile,
      boundary: 'repeat',
      samples: { ...tile.samples, roughness: plane(8, (x) => Number(x % 2 === 0)).values },
    },
    'roughness',
  )
  assert.equal(periodic.state, 'ok')
  const stripe = materialPattern(periodic.source, { kind: 'tiling' })
  assert(stripe.state === 'ok' && stripe.kind === 'tiling')
  check(
    'Seamlessness|Tiling Periodicity|periodicity',
    '1, m',
    [stripe.seam.x.boundary, ...stripe.pitchM],
    [1, 1, null],
  )
  assert.deepEqual(materialPattern(rough.source, { kind: 'tiling' }), {
    state: 'need',
    reason: 'repeat',
  })
  assert.deepEqual(materialPattern(metal.source, { kind: 'slope', edges: [0, 1] }), {
    state: 'need',
    reason: 'physicalHeight',
  })
  assert.deepEqual(
    materialSpatialSource({ ...tile, samples: { ...tile.samples, metallic: undefined } }, 'metallic'),
    { state: 'need', reason: 'missingChannel' },
  )
})
test('A21 / tetrahedron and its reflection / silhouette, obscured thickness and angle integral', (t) => {
  const check = results(t)
  const positions = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  const mesh = { key: 'tetra', positions, corners: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3] }
  const inside = { origin: [0.1, 0.2, 0.2], direction: [1, 0, 0] }
  const surface = a.domains.surface(mesh, {
    unit: 'm',
    rays: [inside, { ...inside, occluded: true }, { ...inside, origin: [3, 3, 3] }],
    mirror: { normal: [1, -1, 0], offset: 0 },
  })
  const area = (3 + Math.sqrt(3)) / 2
  const normalArea = surface.normals.reduce((sum, n) => sum + n.area * n.normal[2], 0)
  check(
    'Mesh|Procedural Modeling|Geometry Analysis|Shape Descriptor|Surface Complexity',
    'triangles, edges, 1/m',
    [surface.complexity.triangles, surface.complexity.edges, surface.area / surface.volume!],
    [4, 6, 6 * area],
  )
  const angle = (3 * Math.PI) / 2 + 3 * Math.SQRT2 * Math.acos(-1 / Math.sqrt(3))
  check(
    'Surface Curvature|Normal Distribution',
    '1/m, m²',
    [
      surface.meanAbsoluteDihedralCurvature,
      normalArea,
      surface.normals.filter((n) => n.normal[2] < 0).reduce((a, n) => a + n.area, 0),
    ],
    [angle / (2 * area), 0, 0.5],
  )
  const [hit, hidden, miss] = surface.rays!
  check(
    'Silhouette Analysis|Thickness Distribution',
    'boolean, m',
    [
      hit.silhouette,
      hidden.silhouette,
      miss.silhouette,
      hit.thickness,
      hidden.thickness,
      miss.thickness,
    ],
    [true, null, false, 0.6, null, null],
  )
  const moved = a.domains.pointDistance(
    positions,
    positions.map(([x, y, z]) => [x, y, z * 2]),
  )
  check(
    'Geometric Symmetry|Chamfer Distance|Hausdorff Distance',
    'm',
    [surface.symmetry!.hausdorff, moved.chamfer, moved.hausdorff],
    [0, 0.25, 1],
  )
  assert.throws(() => a.domains.pointDistance(positions, []))
})

test('A22 / collinear velocity and a rank-one tensor / mask the interior and refine the same revision', (t) => {
  const check = results(t)
  const col = (factor: number) =>
    field.scalar({
      space: 'test',
      origin: [0, 0, 0],
      step: [1, 1, 1],
      size: [4, 4, 4],
      unit: 'm/s',
      values: Array.from({ length: 64 }, (_, i) => factor * ((i % 4) + 1)),
    })
  const u = col(1),
    v = col(-1),
    z = col(0),
    flow = field.vector(u, v, z)
  const tensor = a.domains.tensorSample([flow, flow, flow], [1, 1, 1])
  check('Tensor Field', 'm/s, (m/s)³', [tensor.trace, tensor.determinant], [0, 0])
  const slice = a.domains.vectorSlice(flow, 1)
  function interior(source: a.Source) {
    const lease = source.pin()
    try {
      const w = lease.read([
        [0, 0],
        [4, 4],
      ])
      return Array.from(w.values).filter((_, i) => w.validity[i] === 1)
    } finally {
      lease.release()
    }
  }
  check(
    'Vorticity Distribution|Divergence Distribution',
    '1/s',
    [...interior(slice.vorticity), ...interior(slice.divergence)],
    Array(8).fill(1),
  )
  check(
    'Turbulence Spectrum|Flow Coherence|Field Interaction',
    'm²/s², 1, 1',
    [
      a.domains.turbulence(flow).energy,
      slice.coherence,
      a.domains.fieldInteraction(flow, 0, 1).correlation,
    ],
    [1.25, 1, -1],
  )
  const exact = a.domains.refine({ revision: 8, value: 1, error: 0.5 }, 1, () => ({
    revision: 8,
    value: 1,
    error: 0,
  }))
  check(
    'Virtualized Field|Volume & Field Analysis',
    'status, reads',
    [exact.state, exact.reads],
    ['pass', 1],
  )
  const block = voxel.block({
    size: [2, 1, 1],
    origin: [0, 0, 0],
    cellM: 2,
    states: [voxel.empty, voxel.unavailable],
  })
  check(
    'Volume Occupancy',
    '1',
    [observe.volume(block).knownFraction, ...observe.volume(block).bounds],
    [0, 0, 0.5],
  )
  assert.equal(a.domains.vectorSlice(flow, 1, new Uint8Array(64)).coherence, null)
  assert.equal(a.domains.fieldInteraction(flow, 0, 2).correlation, null)
})
test('A23 / neutral linear ramp and two weighted directions / hide one direction and contaminate one layer', (t) => {
  const check = results(t)
  const total = Float32Array.from({ length: 27 }, (_, i) => 1 + (Math.floor(i / 3) % 3))
  const film = {
    total,
    direct: total.slice(),
    emission: new Float32Array(27),
    indirect: new Float32Array(27),
  }
  const options = {
    width: 3,
    height: 3,
    linear: true,
    independent: true,
    lights: 6,
    volume: 4,
    surface: new Uint8Array(9).fill(1),
  }
  const measured = observe.illumination(film, options)
  assert.equal(measured.state, 'ok')
  check(
    'Luminance Distribution|Dynamic Range|Chromaticity Distribution',
    'linear Y, ratio, RGB share',
    [
      measured.luminance.mean,
      measured.luminance.variance,
      measured.dynamicRange,
      ...measured.chromaticity[0]!,
    ],
    [2, 2 / 3, 3, 1 / 3, 1 / 3, 1 / 3],
  )
  check(
    'Light Density|Spatial Light Variation|Illumination Consistency',
    '1/m³, Y/cell, linear RGB',
    [measured.lightDensity, measured.variation.mean, measured.closure],
    [1.5, 1, 0],
  )
  film.emission[0] = 1
  const leaked = observe.illumination(film, options)
  assert.equal(leaked.state, 'ok')
  assert.equal(leaked.closure, 1)
  const a = {
    solidAngle: 1,
    shadow: 0,
    direction: [1, 0, 0] as const,
    segments: [{ id: 'ray', light: 2, transmission: 0.5 }],
  }
  const b = { ...a, solidAngle: 3, shadow: 1, direction: [-1, 0, 0] as const }
  const signal = observe.radiance([a, b], 'radiance')
  assert.equal(signal.state, 'ok')
  check(
    'Virtualized Radiance|Radiance Analysis|Shadow Distribution|Radiance Directionality',
    'radiance·sr, 1',
    [signal.energy, signal.shadow!.mean, signal.shadow!.variance, ...signal.direction!],
    [8, 0.75, 3 / 16, -0.5, 0, 0],
  )
  assert.deepEqual(observe.radiance([a, { ...b, direction: undefined }], 'radiance'), {
    state: 'need',
    reason: 'linearDirection',
  })
})
test('A28 / four square metres, one occupied cell / close the second cell and shorten observation exposure', (t) => {
  const check = results(t)
  const source: a.gameplay.Survey = {
    width: 2,
    height: 1,
    bounds: [
      [0, 0],
      [2, 2],
    ],
    window: [0, 2],
    clock: {
      scope: 'test',
      generation: 1,
      producerClock: 'sim',
      frameOfReference: 'm',
      originRevision: 0,
      hz: 2,
      first: 0,
      end: 4,
      startSeconds: 0,
      committedThrough: 3,
    },
    cells: [
      { open: true, travelCost: 2, sight: { visible: 1, tested: 4 }, dwellSeconds: 2 },
      { open: true, travelCost: null },
    ],
    sites: [
      { id: 'a', generation: 2, x: 0.5, z: 1, resource: 8, influence: { radiusM: 2, strength: 6 } },
    ],
    encounters: [
      { id: 'one', tick: 1, x: 0.5, z: 1 },
      { id: 'two', tick: 3, x: 1.5, z: 1 },
    ],
  }
  const s = a.gameplay.survey(source)
  const [x, y] = s.map
  assert(x && y)
  check(
    'Spatial Collection|Gameplay Spatial Analysis|Entity Density|Encounter Distribution',
    'count, 1/m², 1/(m²·s)',
    [s.entities, s.entityDensity, s.encounters, s.encounterRate],
    [1, 0.25, 2, 0.25],
  )
  check(
    'Navigation Coverage|Accessibility|Visibility Distribution|Activity Heatmap',
    '1, 1, 1, actor/m²',
    [s.navigationCoverage, s.reachability, x.visibility, y.visibility, x.activity],
    [1, 0.5, 0.25, null, 0.5],
  )
  check(
    'Resource Distribution|Influence Field',
    'count, units, influence',
    [x.resources, x.amount, y.amount, x.influence, y.influence],
    [1, 8, 0, 6, 3],
  )
  const blocked = a.gameplay.survey({ ...source, cells: [source.cells[0], { open: false }] })
  assert.equal(blocked.navigationCoverage, 0.5)
  assert.equal(blocked.encounters, 1)
  assert.equal(blocked.map[1], null)
  const partial = a.gameplay.survey({ ...source, clock: { ...source.clock, committedThrough: 1 } })
  assert.deepEqual([partial.missing, partial.exposure, partial.encounters], [1, 1, 1])
  assert.equal('levelBalance' in s, false)
})
