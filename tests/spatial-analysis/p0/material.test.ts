import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as analysis from 'everlight-engine/observation/analysis'
import {
  materialSpatialSource,
  spatialImage,
  imagePalette,
  imageComposition,
  compareMaterial,
} from '@everlight/rendering/material'
import { bind, channel, fullSet, materialFixture } from '../material.js'
import { results } from '../coverage.js'

const { math } = analysis
test('A04 / straight RGBA / opacity, linear colour, centroid and gradients', (t) => {
  function image(value: (x: number) => number, alpha = (_x: number) => 1) {
    return spatialImage({
      width: 4,
      height: 4,
      encoding: 'float',
      rgba: Array.from({ length: 16 }, (_, i) => {
        const y = value(i % 4)
        return [y, y, y, alpha(i % 4)]
      }).flat(),
    })
  }
  const ramp = image((x) => Number(x >= 2))
  const before = imageComposition(ramp.luminance, 0.25, 'clamp')
  const check = results(t)
  const colors = imagePalette(ramp, 2)
  check(
    'Color Histogram|Color Palette|palette',
    'mass by RGB bin, ordered bin indices',
    [...colors.histogram, ...colors.palette.map((p) => p.index)],
    [8, 0, 0, 0, 0, 0, 0, 8, 0, 7],
  )
  check(
    'Luminance Distribution|기존 이미지 처리 검토',
    'samples',
    math.histogram(ramp.luminance, [0, 0.5, 1]).mass,
    [8, 8],
  )
  check(
    'Composition Analysis|Contrast Analysis|contrast|Edge Analysis|edgeDensity|Image Sharpness',
    'normalized centroid, RMS contrast, fraction and squared Laplacian units',
    [...before.center!, before.contrast, before.edgeDensity, before.sharpness],
    [0.75, 0.5, 0.5, 0.5, 0.5],
  )
  const half = spatialImage({
    width: 2,
    height: 2,
    encoding: 'float',
    rgba: Array(4).fill([0.5, 0, 0, 1]).flat(),
  })
  // Preserve the calibration range (max-min) separately from normalized HSV saturation.
  const channels = [half.red, half.green, half.blue].map((g) => g.values[0])
  const range = Math.max(...channels) - Math.min(...channels)
  check(
    'saturation',
    'linear RGB range, HSV ratio',
    [range, math.moments(half.saturation).mean, math.moments(ramp.saturation).mean],
    [0.5, 1, 0],
  )
  assert.deepEqual(before.center, [0.75, 0.5])
  assert.equal(before.contrast, 0.5)
  assert.equal(before.edgeDensity, 0.5)
  assert.equal(before.sharpness, 0.5)
  assert.deepEqual(
    imagePalette(ramp, 2).palette.map((p) => [p.index, p.mass]),
    [
      [0, 8],
      [7, 8],
    ],
  )
  const hidden = image(
    (x) => Number(x >= 2),
    (x) => (x < 2 ? 0.5 : 0),
  )
  assert.deepEqual(imageComposition(hidden.luminance, 0.25, 'clamp'), {
    center: null,
    contrast: 0,
    edgeDensity: 0,
    sharpness: 0,
  })
  assert.deepEqual(imagePalette(hidden, 2).palette, [{ mass: 4, index: 0, rgb: [0.25, 0.25, 0.25] }])
  const red = spatialImage({
    width: 2,
    height: 2,
    encoding: 'srgb8',
    rgba: Array(4).fill([128, 0, 0, 255]).flat(),
  })
  assert.ok(Math.abs(math.moments(red.luminance).mean! - 0.2126 * 0.21586050011389926) < 1e-7)
  assert.equal(math.moments(red.saturation).mean, 1)
  assert.equal(math.moments(ramp.saturation).mean, 0)
  assert.equal(imageComposition(red.luminance, 0.1).sharpness, null)
  assert.throws(() => imagePalette(red, 0), /bins/)
  assert.throws(
    () => imagePalette({ ...red, green: { ...red.green, weight: [0.5, 1, 1, 1] } }),
    /weight/,
  )
  assert.deepEqual(imagePalette({ ...red, green: { ...red.green, mask: [0, 0, 0, 0] } }).palette, [])
})
const evidence = JSON.parse(
  readFileSync(
    new URL('../../../docs/features/spatial-analysis/contract-results.json', import.meta.url),
    'utf8',
  ),
)
function usable<T>(r: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}

test('A06 / PH04 and existing material IR / rotate roughness, then change one generator port', async (t) => {
  const { reference, shift64, candidate, edited, bindings } = materialFixture()
  assert.equal(Object.keys(evidence.results).length, 15)
  const sorted = (a: ArrayLike<number>) => Float64Array.from(a).sort()
  assert.deepEqual(sorted(reference.samples.roughness!), sorted(shift64.samples.roughness!))
  assert.deepEqual(candidate.samples.roughness, edited.samples.roughness)
  assert.deepEqual(candidate.samples.color, edited.samples.color)
  const plan = usable(
    analysis.compile(JSON.parse(JSON.stringify(analysis.request(analysis.contrast())))),
  )
  const values: Record<string, number> = {}
  const runs = []
  for (const [name, input] of Object.entries(bindings)) {
    const traces: analysis.Trace[] = []
    const d = usable(await analysis.execute(plan, input, { trace: (t) => traces.push(t) }))
    const a = d.features.contrast
    const { n, tails: b } = evidence.results[name]
    assert.equal(a.state, 'ok')
    assert.equal(a.n, n)
    assert.deepEqual(a.counts, [b.lowN, b.highN])
    assert.deepEqual(a.cutM, [b.lo, b.hi])
    const maximum = Math.max(
      Math.abs(a.value! - b.delta),
      Math.abs(a.means![0] - b.low),
      Math.abs(a.means![1] - b.high),
    )
    assert.ok(maximum <= 1e-9, name + ' error ' + maximum)
    assert.deepEqual(a.region, input.roi)
    assert.equal(traces[0].cells, 2 * n)
    values[name] = a.value!
    runs.push({
      name,
      commit: input.h.stamp.commit,
      expected: b.delta,
      actual: a,
      maximum,
      trace: traces[0],
    })
  }
  assert.ok(values.reference < 0 && values.shift64 > 0)
  assert.notEqual(values.candidate, values.edited)
  assert.ok(values.Yref > values.Yedit && values.Yedit > values.Ybase)
  console.log(
    JSON.stringify({ test: 'A06', plan: plan.profileKey, baseline: 'contract-results.json', runs }),
  )

  const h = analysis.input('h', { unit: 'm', quantity: 'height' })
  const v = analysis.input('v', { unit: 'normalized', quantity: 'ratio' })
  const normal = analysis.input('normal', { unit: 'normalized', quantity: 'ratio' })
  const hist = usable(
    analysis.compile(
      analysis.request(
        analysis.profile({
          height: analysis.histogram(h, [-1, 0, 1]),
          normal: analysis.histogram(normal, [-1, 0, 1]),
          rough: analysis.histogram(v, [0, 0.5, 1]),
          joint: analysis.correlation(analysis.pair(h, v)),
        }),
      ),
    ),
  )
  async function features(surface: typeof reference) {
    return usable(
      await analysis.execute(hist, {
        h: channel(surface, 'height'),
        v: channel(surface, 'roughness'),
        normal: channel(surface, 'normalY'),
      }),
    ).features
  }
  const a = await features(reference),
    b = await features(shift64)
  const check = results(t)
  const { normal: rawNormals, roughness: rawRough, heightM: rawHeight } = fullSet(reference)
  function massAtCut(raw: ArrayLike<number>, cut: number) {
    let low = 0
    for (let i = 0; i < raw.length; i++) if (raw[i] < cut) low++
    return [(4 * low) / raw.length, (4 * (raw.length - low)) / raw.length]
  }
  const y = Array.from({ length: 128 ** 2 }, (_, i) => rawNormals![i * 3 + 1])
  check(
    'Height Distribution|heightDistribution',
    'm² below and above 0 m',
    a.height.distribution!,
    massAtCut(rawHeight!, 0),
  )
  check(
    'Normal Distribution|normalDistribution',
    'm² by tangent Y sign',
    a.normal.distribution!,
    massAtCut(y, 0),
  )
  check(
    'Roughness Distribution|roughnessDistribution',
    'm² below and above 0.5',
    a.rough.distribution!,
    massAtCut(rawRough, 0.5),
  )
  check(
    'PBR Channel Correlation|channelCorrelation',
    'absolute Pearson change',
    [Math.abs(a.joint.value! - b.joint.value!)],
    [0.1055086575694214],
  )
  const expected = evidence.results
  check(
    'Procedural Material|Image / Texture Analysis Profile',
    'normalized contrast',
    [values.candidate, values.edited],
    [expected.candidate.tails.delta, expected.edited.tails.delta],
  )
  for (const key of ['height', 'normal', 'rough']) {
    assert.deepEqual(a[key].distribution, b[key].distribution)
    assert.equal(
      a[key].distribution!.reduce((x, y) => x + y),
      4,
    )
  }
  assert.ok(Math.abs(Math.abs(a.joint.value! - b.joint.value!) - 0.1055086575694214) < 1e-9)
  const rgb = {
    ...reference,
    samples: { ...reference.samples, normal: undefined, heightM: undefined, roughness: undefined },
  }
  for (const c of ['height', 'normalY', 'roughness'] as const)
    assert.deepEqual(materialSpatialSource(rgb, c), { state: 'need', reason: 'missingChannel' })
})

test('A08 / PH04 / query improvement and regression for three paired seeds', async () => {
  const fixture = materialFixture()
  const plan = usable(analysis.compile(analysis.request(analysis.contrast())))
  const target = usable(await analysis.execute(plan, fixture.bindings.Yref))
  const ref = fullSet(fixture.reference)
  for (const [seed, beforeTV, afterTV] of [
    [7, 0.09861496, 0.1001098],
    [8, 0.09039302, 0.09141814],
    [9, 0.09394438, 0.09615546],
  ]) {
    const { candidate, edited } = seed === 7 ? fixture : fixture.controls(seed)
    const a = usable(await analysis.execute(plan, bind(candidate, 'luminance')))
    const b = usable(await analysis.execute(plan, bind(edited, 'luminance')))
    const previous = analysis.compare(target, a)
    const next = analysis.compare(target, b, {}, previous)
    const row = analysis.rows(next, { channel: 'luminance', sort: 'change', limit: 1 }).rows[0]
    assert.ok(row.change !== null && row.change < 0)
    const diagnostics = [candidate, edited].map((input) => compareMaterial(ref, fullSet(input)))
    const [before, after] = diagnostics.map((x) => x.diagnostics.normalEnergyTV)
    assert.ok(before !== undefined && after !== undefined)
    assert.ok(Math.abs(before - beforeTV) < 1e-6 && Math.abs(after - afterTV) < 1e-6)
    assert.ok(after > before)
    for (const d of diagnostics) {
      assert.equal(d.emss, null)
      assert.ok(d.reasons.includes('capture.missing'))
    }
    console.log(
      JSON.stringify({
        test: 'A08',
        seed,
        plan: plan.profileKey,
        metric: row,
        normalEnergyTV: { before, after },
        reasons: diagnostics[0].reasons,
      }),
    )
  }
})

function footprint(sign: number) {
  const values = new Uint8Array(64 * 64)
  for (const [x, y] of [
    [0, 2],
    [3, 0],
    [1, 2],
  ])
    for (const [u, v] of [
      [2, 1],
      [3, 0],
      [0, 1],
      [2, 2],
    ])
      values[16 + x + sign * u + 64 * (16 + y + sign * v)] = 1
  return values
}

// Independent breadth-first traversal, using distances between occupied points only.
function oracle(data: Uint8Array, connectivity: 4 | 8, repeat: boolean) {
  const left = new Set(Array.from(data.keys()).filter((i) => data[i]))
  const distance = (a: number, b: number) => {
    const d = Math.abs(a - b)
    return repeat ? Math.min(d, 64 - d) : d
  }
  const sizes = []
  while (left.size) {
    const todo = [left.values().next().value!]
    left.delete(todo[0])
    for (let j = 0; j < todo.length; j++)
      for (const b of left) {
        const a = todo[j]
        const x = distance(a % 64, b % 64),
          y = distance(a >> 6, b >> 6)
        if ((connectivity === 4 ? x + y : Math.max(x, y)) <= 1) {
          left.delete(b)
          todo.push(b)
        }
      }
    sizes.push(todo.length)
  }
  return sizes
}

test('A06 / equal-power masks / change connectivity and split across a periodic corner', () => {
  const a = footprint(1),
    b = footprint(-1)
  function differences(data: Uint8Array) {
    const pts = Array.from(data.keys()).filter((i) => data[i])
    return pts.flatMap((i) => pts.map((j) => [(i % 64) - (j % 64), (i >> 6) - (j >> 6)])).sort()
  }
  assert.deepEqual(differences(a), differences(b))
  const counts = []
  for (const values of [a, b]) {
    const g = { width: 64, height: 64, values }
    const lease = analysis.grid({ ...g, unit: 'normalized', quantity: 'ratio', role: 'mask' }).pin()
    // Without a proven local merge, assemble the disjoint windows then rerun globally.
    const restored = new Uint8Array(values.length)
    try {
      for (const box of analysis.windows
        .tiles(
          [
            [0, 0],
            [64, 64],
          ],
          [17, 17],
        )
        .reverse()) {
        const [[x, y], [r, t]] = box
        const block = lease.read([
          [x, y],
          [r, t],
        ])
        for (let j = 0; j < t - y; j++)
          restored.set(block.values.subarray(j * (r - x), (j + 1) * (r - x)), x + (j + y) * 64)
      }
    } finally {
      lease.release()
    }
    assert.deepEqual(restored, values)
    const corner = Uint8Array.from(
      values,
      (_, i) => values[(((i % 64) + 17) % 64) + 64 * ((Math.floor(i / 64) + 17) % 64)],
    )
    for (const connectivity of [4, 8] as const) {
      const sizes = oracle(values, connectivity, false)
      counts.push(sizes.length)
      assert.deepEqual(math.components({ ...g, values: restored }, 0.5, { connectivity }).sizes, sizes)
      for (const repeat of [false, true]) {
        const actual = math.components({ ...g, values: corner }, 0.5, { connectivity, repeat })
        assert.deepEqual(actual.sizes, oracle(corner, connectivity, repeat))
        if (repeat) assert.equal(actual.count, sizes.length)
      }
    }
  }
  assert.deepEqual(counts, [2, 1, 3, 2])
})
