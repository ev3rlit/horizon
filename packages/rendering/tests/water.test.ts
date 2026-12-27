import assert from 'node:assert/strict'
import test from 'node:test'
import {
  balanceFlow,
  cascadesOf,
  cascadeWaves,
  createFourier,
  createWaveField,
  createRaster,
  declareWaves,
  evaluateField,
  fields,
  fourierStages,
  gerstnerWaves,
  gravity,
  groupSpeed,
  loopedTurns,
  pathFlow,
  significantHeight,
  slopeFlow,
  solveWaves,
  spectralWaves,
  spectrumOf,
  spreadFactor,
  standingShare,
  swell,
  waterBodies,
  waterHost,
  waterSlots,
  waterQuery,
  waveFrequency,
  waveLoop,
  waveNumber,
  windSea,
  type WaveDeclaration,
} from '../src/features'
import { sceneHost } from '../src/host'
import { input, render } from '../src/index'
import { createDisplayGroup } from '../src/integration/group'
import { basic, camera, setup, uniformsOf, world } from './host-kit'

const near = (value: number, expected: number, share: number, what = '') =>
  assert.ok(
    Math.abs(value - expected) <= share * Math.abs(expected),
    `${what} ${value} is not within ${share * 100} % of ${expected}`,
  )
const sea = (wind: number, fetch: number) =>
  spectrumOf({ systems: [windSea({ wind: [wind, 0], fetch })], depth: null, shortest: 0.01 })

test('dispersion: long waves follow gravity, shallow ones the depth, and the inverse is exact', () => {
  near(waveFrequency(0.1, null), Math.sqrt(gravity * 0.1), 1e-4)
  // Shallow water: every wave runs at the square root of g d.
  near(waveFrequency(0.001, 2) / 0.001, Math.sqrt(gravity * 2), 1e-4)
  near(groupSpeed(0.001, 2), Math.sqrt(gravity * 2), 1e-4)
  near(groupSpeed(0.05, null), 0.5 * Math.sqrt(gravity / 0.05), 1e-3)
  for (const k of [0.01, 0.4, 20, 600]) near(waveNumber(waveFrequency(k, 5), 5), k, 1e-6)
  // A wave returns to its start after the loop, with a period that is hardly changed.
  near((loopedTurns(0.05, null) * 2 * Math.PI) / waveLoop, waveFrequency(0.05, null), 2e-3)
})

test('spread of directions: its integral is 1 for every exponent', () => {
  for (const s of [0, 0.7, 2, 16, 75, 400]) {
    let sum = 0
    for (let i = 0; i < 20000; i++)
      sum += Math.cos((((i + 0.5) / 20000) * 2 - 1) * (Math.PI / 2)) ** (2 * s)
    near((spreadFactor(s) * sum * 2 * Math.PI) / 20000, 1, 1e-4, `s ${s}`)
  }
})

test('significant height: it follows from wind and fetch as JONSWAP measured it', () => {
  for (const [wind, fetch] of [
    [8, 2e4],
    [12, 1e5],
    [20, 2e5],
  ] as const) {
    const reach = (gravity * fetch) / wind ** 2
    const peak = (22 * gravity) / wind / Math.cbrt(reach)
    // Goda's integral of the spectrum for a peakedness g: (0.06533 g^0.8015 + 0.13467) a g^2 / w^4.
    const variance = 0.3048 * 0.076 * reach ** -0.22 * (gravity ** 2 / peak ** 4)
    near(significantHeight(sea(wind, fetch)), 4 * Math.sqrt(variance), 0.01, `wind ${wind}`)
    // Hasselmann et al. 1973 also fitted the height by itself, which does not agree better than this.
    const seen = ((0.0016 * wind ** 2) / gravity) * Math.sqrt(reach)
    near(significantHeight(sea(wind, fetch)), seen, 0.3, `wind ${wind}`)
  }
  const old = spectrumOf({
    systems: [swell({ height: 2.5, period: 11, toward: [1, 1] })],
    ...{ depth: null, shortest: 0.01 },
  })
  near(significantHeight(old), 2.5, 0.01)
  near(old.peak, ((2 * Math.PI) / 11) ** 2 / gravity, 0.02)
})

test('slopes: their variance lies near what Cox and Munk saw in the glitter of the sun', () => {
  for (const wind of [5, 10, 14]) {
    const seen = 0.003 + 0.00512 * wind
    const made = sea(wind, 3e5).slopeVariance()
    assert.ok(made > seen * 0.5 && made < seen * 2, `wind ${wind}: ${made} against ${seen}`)
  }
})

test('shallow water: the TMA factor takes height from long waves only', () => {
  const systems = [windSea({ wind: [15, 0], fetch: 2e5 })]
  const deep = spectrumOf({ systems, depth: null, shortest: 0.01 })
  const flat = spectrumOf({ systems, depth: 5, shortest: 0.01 })
  assert.ok(significantHeight(flat) < 0.6 * significantHeight(deep))
  near(flat.variance(3, 10), deep.variance(3, 10), 0.03)
})

test('cascades: bands touch, do not overlap and hold what they show', () => {
  const spectrum = sea(12, 1e5)
  const options = { count: 4, resolution: 256, largest: null, smallest: 5 }
  const cascades = cascadesOf(spectrum, options)
  cascades.forEach(({ size, band }, i) => {
    if (i) near(band[0], cascades[i - 1].band[1], 1e-12)
    assert.ok(band[1] * size <= Math.PI * 256, 'waves of two texels and more')
    if (i) assert.ok((band[0] * size) / (2 * Math.PI) > 4, 'several waves fit')
  })
  const whole = cascades.reduce((sum, { band }) => sum + spectrum.variance(...band), 0)
  near(whole, spectrum.variance(), 0.01)
})

test('waves of a cascade: their variance is that of the band', () => {
  const spectrum = sea(12, 1e5)
  const cascades = cascadesOf(spectrum, { count: 4, resolution: 128, largest: null, smallest: 5 })
  const cascade = cascades[1]
  let [sum, count] = [0, 0]
  for (let seed = 0; seed < 12; seed++) {
    const start = cascadeWaves(spectrum, cascade, 128, seed)
    // h = h0 e^-iwt + its conjugate: the mean square is 2 |h0|^2 for each.
    let variance = 0
    for (let i = 0; i < start.length; i += 4) variance += 2 * (start[i] ** 2 + start[i + 1] ** 2)
    sum += variance
    count++
  }
  near(sum / count, spectrum.variance(...cascade.band), 0.05)
})

test('Fourier transform: it equals the direct sum', () => {
  const size = 16
  const data = Float64Array.from({ length: size * size * 2 }, (_, i) => Math.sin(i * 12.9898) * 3)
  const given = data.slice()
  createFourier(size).inverse(data)
  let most = 0
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let [re, im] = [0, 0]
      for (let m = 0; m < size; m++)
        for (let n = 0; n < size; n++) {
          const angle = (2 * Math.PI * (n * x + m * y)) / size
          const at = 2 * (m * size + n)
          re += given[at] * Math.cos(angle) - given[at + 1] * Math.sin(angle)
          im += given[at] * Math.sin(angle) + given[at + 1] * Math.cos(angle)
        }
      const at = 2 * (y * size + x)
      most = Math.max(most, Math.abs(data[at] - re), Math.abs(data[at + 1] - im))
    }
  assert.ok(most < 1e-9, `${most}`)
  for (const n of [64, 128, 256, 512])
    assert.equal(
      fourierStages(n).reduce((product, { radix }) => product * radix, 1),
      n,
    )
})

const declared: WaveDeclaration = {
  ...declareWaves({ systems: [windSea({ wind: [9, 3], fetch: 5e4 })] }),
  ...{ kind: 'spectral', count: 3, resolution: 64, largest: null, smallest: 6 },
}
const moments = (field: ReturnType<typeof createWaveField>, extent: number) => {
  let [mean, square] = [0, 0]
  const steps = 90
  for (let j = 0; j < steps; j++)
    for (let i = 0; i < steps; i++) {
      const height = field.displacement((i * extent) / steps, (j * extent) / steps)[1]
      mean += height / steps ** 2
      square += height ** 2 / steps ** 2
    }
  return { mean, variance: square - mean ** 2 }
}

test('waves in space: height, continuity, travel and return', () => {
  const field = createWaveField(declared)
  const expected = field.waves.cascades.reduce(
    (sum, { band }) => sum + field.waves.spectrum.variance(...band),
    0,
  )
  const { mean, variance } = moments(field, field.waves.cascades[0].size * 3)
  assert.ok(Math.abs(mean) < 0.15 * Math.sqrt(expected))
  // One moment of a few long waves scatters much more than their mean over all seeds.
  near(variance, expected, 0.4)
  const before = field.displacement(12.3, -45.6)
  field.advance(1.5)
  assert.ok(Math.abs(field.displacement(12.3, -45.6)[1] - before[1]) > 1e-3, 'they move')
  field.advance(waveLoop)
  field.displacement(12.3, -45.6).forEach((value, i) => assert.ok(Math.abs(value - before[i]) < 1e-6))
})

test('wave trains: they have the height of the spectrum', () => {
  const field = createWaveField({ ...declared, kind: 'trains', count: 48 } as WaveDeclaration)
  const wanted = field.waves.spectrum.variance()
  const made = field.waves.trains.reduce((sum, { amplitude }) => sum + amplitude ** 2 / 2, 0)
  near(made, wanted, 0.03)
  near(moments(field, 900).variance, wanted, 0.35)
})

test('foam: it covers what Monahan measured, and calm water has none', () => {
  const field = createWaveField({
    ...declared,
    ...{ resolution: 128, count: 1, largest: 200 },
    ...{ sea: { ...declared.sea, systems: [windSea({ wind: [18, 0], fetch: 2e5 })] } },
  } as WaveDeclaration)
  const [threshold] = field.waves.thresholds
  const step = 200 / 128
  let folded = 0
  for (let j = 0; j < 128; j++)
    for (let i = 0; i < 128; i++) {
      const at = (a: number, b: number) => field.displacement((i + a) * step, (j + b) * step)
      const [east, west, south, north] = [at(1, 0), at(-1, 0), at(0, 1), at(0, -1)]
      const xx = 1 + (east[0] - west[0]) / (2 * step)
      const zz = 1 + (south[2] - north[2]) / (2 * step)
      const xz = (south[0] - north[0]) / (2 * step)
      if (xx * zz - xz * xz < threshold) folded += 1 / 128 ** 2
    }
  const wanted = (3.84e-6 * 18 ** 3.41) / 3
  assert.ok(folded > wanted * 0.35 && folded < wanted * 2.2, `${folded} against ${wanted}`)
  const calm = solveWaves({
    ...declared,
    sea: { ...declared.sea, systems: [windSea({ wind: [0, 0] })] },
  })
  assert.ok(calm.thresholds.every((value) => value < -1e8))
  assert.equal(calm.spectrum.variance(), 0)
})

test('waves in shallow water: they break down to a share of the depth', () => {
  near(standingShare(2, 100, 0), 1, 1e-3)
  near(2 * standingShare(2, 0.3, 0), 0.18, 0.01)
  assert.equal(standingShare(2, -5, 0.15), 0)
  assert.equal(standingShare(0, 1, 0.15), 1)
})

test('flow: Manning on a slope, along a curve, and around what is dry', () => {
  const down = evaluateField(
    slopeFlow(fields.constant([0.01, 0]) as never, { depth: 1, roughness: 0.03 }),
  )(0, 0, 0) as readonly number[]
  near(down[0], -Math.sqrt(0.01) / 0.03, 1e-3)
  const stream = evaluateField(
    pathFlow(
      fields.path([
        [0, 0],
        [100, 0],
      ]),
      { speed: 2, width: 10 },
    ),
  )
  const middle = stream(50, 0, 0.5) as readonly number[]
  near(middle[0], 2, 0.01)
  assert.ok(Math.abs(middle[1]) < 1e-3)
  assert.deepEqual((stream(50, 0, 7) as readonly number[]).map(Math.abs), [0, 0])

  const grid = { columns: 65, rows: 33, spacing: 1, origin: [0, 0] as const }
  const depth = new Float32Array(65 * 33)
  const guess = new Float32Array(65 * 33 * 2)
  for (let j = 0; j < 33; j++)
    for (let i = 0; i < 65; i++) {
      const wall = j === 0 || j === 32
      const rock = Math.hypot(i - 32, j - 16) < 6
      depth[j * 65 + i] = wall || rock ? 0 : 1
      guess[2 * (j * 65 + i)] = 1
    }
  const flow = balanceFlow(createRaster(grid, guess, 2), createRaster(grid, depth))
  const at = (i: number, j: number, c: number) => flow.data[2 * (j * 65 + i) + c]
  const through = (i: number) => {
    let sum = 0
    for (let j = 1; j < 32; j++) sum += at(i, j, 0)
    return sum
  }
  // The same water passes every section, so it is faster beside the rock.
  near(through(32), through(8), 0.05)
  assert.ok(at(32, 23, 0) > 1.4 && at(24, 16, 0) < 0.5)
  assert.equal(at(32, 16, 0), 0)
})

test('bodies: the one that covers a place best decides, and silence stays silent', () => {
  const lake = { level: 5, inside: fields.step(fields.coordinate('x'), 0) }
  const document = waterBodies({ range: [0, 5] }, { level: 0, inside: 0.6 }, { ...lake, agitation: 0.2 })
  assert.deepEqual(
    document.features.map(({ id }) => id).filter((id) => id.startsWith('field.water')),
    ['field.water.level', 'field.water.coverage', 'field.water.agitation'],
  )
  assert.throws(() => waterBodies({ range: [3, 1] }, lake), /range/)
})

test('query: it finds the water over a place, not the water that rests there', () => {
  const waves = createWaveField(declared)
  const query = waterQuery({ waves, level: 3, inside: fields.step(fields.coordinate('x'), -1000) })
  query.update(7)
  // Walks from a resting place to where its water is now.
  for (const [qx, qz] of [
    [3, 8],
    [-40, 12],
    [120, -77],
  ]) {
    const way = waves.displacement(qx, qz)
    assert.ok(Math.abs(query.height(qx + way[0], qz + way[2])! - (3 + way[1])) < 5e-3)
  }
  assert.equal(query.height(-2000, 0), null)
  const n = query.normal(3, 8)
  near(Math.hypot(...n), 1, 1e-9)
  assert.ok(n[1] > 0.8)
  // A current carries the waves along and leaves their height.
  const stream = waterQuery({ waves, level: 0, flow: [2, 0] })
  stream.update(7)
  let square = 0
  for (let i = 0; i < 2000; i++)
    square += stream.height((i % 50) * 9.7, Math.floor(i / 50) * 11.3)! ** 2 / 2000
  near(Math.sqrt(square), Math.sqrt(waves.waves.spectrum.variance()), 0.3)
})

const seaWorld = (revision: number, speed: number) =>
  world('sea', { revision, environment: { wind: [speed, 0] } })

test('a five percent wind change advances the input revision without changing the solved wave revision', async () => {
  const scene = sceneHost()
  const revisions: number[][] = []
  const { view, renderer } = setup({
    modules: [
      waterHost(),
      {
        ...scene,
        inputs: {
          ...scene.inputs,
          'camera.exposure': (context) => {
            const revision = ['waves.inputRevision', 'waves.solvedRevision', 'waves.version'].map(
              (key) => Number(context.input(key)),
            )
            context.afterSubmit(() => revisions.push(revision))
            return 1
          },
        },
      },
    ],
  })
  const document = render.define(
    'sea',
    basic,
    waterSlots(),
    gerstnerWaves({ count: 4, systems: [windSea({ wind: input('wind') })] }),
  )
  const a = await view({ document, world: seaWorld(10, 10) })
  a.render({ time: 0, delta: 0 })
  await a.update({ world: seaWorld(11, 10.5) })
  a.render({ time: 1, delta: 1 })
  await a.update({ world: seaWorld(12, 10.51) })
  a.render({ time: 2, delta: 1 })
  assert.deepEqual(revisions, [
    [10, 10, 1],
    [11, 10, 1],
    [12, 12, 2],
  ])
  renderer.dispose()
})

const waveDocument = (seed = 4) =>
  render.define(
    'sea',
    basic,
    waterSlots(),
    spectralWaves({
      systems: [windSea({ wind: input('wind') })],
      spectral: { count: 2, resolution: 64 },
      seed,
    }),
  )

function recordedSea(compute = true) {
  const recording = setup({ modules: [sceneHost(), waterHost()], recording: { compute } })
  const writes = () =>
    recording.all('writeTexture').filter((w) => w.to.texture.startsWith('waves.start#'))
  const layers = () => writes().map(({ to, bytes }) => [to.layer, bytes])
  return { ...recording, writes, layers }
}

// Two RGBA32F layers. Count actual device transfers even when the host pass still runs.
const spectrumLayers = [
  [0, 64 * 64 * 16],
  [1, 64 * 64 * 16],
]
for (const compute of [true, false]) {
  test(`spectral waves reuse the initial spectrum while time advances (${compute ? 'WGSL' : 'GLSL'})`, async (t) => {
    const { device, view, renderer, work, layers } = recordedSea(compute)
    t.after(() => renderer.dispose())
    const a = await view({ document: waveDocument(), world: seaWorld(10, 10) })
    await a.show('waves.height')
    const draw = (time: number, cut = false) => {
      device.clear()
      a.render({ time, delta: time ? 1 : 0, cut })
      const updates = work('waves.evolve')
      assert.ok(updates.length > 0)
      assert.deepEqual(uniformsOf(updates[0]).part, [Math.fround(time / waveLoop)])
      return layers()
    }
    assert.deepEqual(draw(0), spectrumLayers)
    assert.deepEqual(draw(1), [])
    await a.update({ world: seaWorld(11, 10.5), size: [128, 64] })
    assert.deepEqual(draw(2, true), [])
    await a.update({ world: seaWorld(12, 10.51) })
    assert.deepEqual(draw(3), spectrumLayers)
    assert.deepEqual(draw(4), [])
    await a.update({ document: waveDocument(5) })
    assert.deepEqual(draw(5), spectrumLayers)
  })
}

test('two cameras share the spectrum but each evolves waves, including after a wind change', async (t) => {
  const { device, view, renderer, work, layers } = recordedSea()
  const group = createDisplayGroup()
  t.after(() => {
    group.dispose()
    renderer.dispose()
  })
  const document = waveDocument()
  const sea = seaWorld(1, 10)
  const a = await view({ document, world: sea })
  const b = await view({
    id: 'second',
    document,
    world: sea,
    camera: { ...camera, position: [1, 2, 5] },
  })
  await Promise.all([a.show('waves.height'), b.show('waves.height')])
  const draw = (seq: number) => {
    device.clear()
    group.render({ seq, time: seq, delta: seq ? 1 : 0, views: seq % 2 ? [b, a] : [a, b] })
    assert.equal(work('waves.evolve').length, 2)
    return layers()
  }
  assert.deepEqual(draw(0), spectrumLayers)
  await b.update({ world: seaWorld(2, 12) })
  assert.deepEqual(draw(1), spectrumLayers)
  assert.deepEqual(draw(2), [])
})

test('returning to a spectral document fills replacement storage even with identical wind', async (t) => {
  const { device, view, renderer, layers, writes } = recordedSea()
  t.after(() => renderer.dispose())
  const document = waveDocument()
  const a = await view({ document, world: seaWorld(1, 10) })
  await a.show('waves.height')
  a.render({ time: 0, delta: 0 })
  const texture = writes()[0].to.texture
  await a.show(null)
  await a.update({ document: basic })
  a.render({ time: 1, delta: 1 })
  assert.ok(!device.live.includes(texture))
  await a.update({ document })
  await a.show('waves.height')
  device.clear()
  a.render({ time: 2, delta: 1 })
  assert.deepEqual(layers(), spectrumLayers)
  assert.notEqual(writes()[0].to.texture, texture)
})

test('a partial spectrum upload does not mark the other layers as ready', async (t) => {
  const { device, view, renderer, layers } = recordedSea()
  t.after(() => renderer.dispose())
  const a = await view({ document: waveDocument(), world: seaWorld(1, 10) })
  await a.show('waves.height')
  const write = device.writeTexture
  device.writeTexture = (to, region, data) => {
    if (to.layer === 1) throw Error('interrupted spectrum')
    write(to, region, data)
  }
  assert.throws(() => a.render({ time: 0, delta: 0 }), /interrupted spectrum/)
  assert.deepEqual(layers(), spectrumLayers.slice(0, 1))
  device.writeTexture = write
  device.clear()
  a.render({ time: 0, delta: 0 })
  assert.deepEqual(layers(), spectrumLayers)
  device.clear()
  a.render({ time: 1, delta: 1 })
  assert.deepEqual(layers(), [])
})
