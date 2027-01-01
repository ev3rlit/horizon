import assert from 'node:assert/strict'
import test from 'node:test'
import {
  materialNormalDistribution,
  materialPattern,
  materialSpatialSource,
  type MaterialObservation,
} from '@everlight/rendering/material'
import * as analysis from 'everlight-engine/observation/analysis'
import { bind, channel, materialFixture } from '../material.js'

function plane(
  f: (x: number, y: number) => number,
  boundary: MaterialObservation['boundary'] = 'valid',
) {
  return analysis.grid({
    width: 64,
    height: 64,
    values: Float64Array.from({ length: 4096 }, (_, i) => f(i % 64, i >> 6)),
    quantity: 'ratio',
    unit: 'normalized',
    role: 'coverage',
    boundary,
    step: [1 / 64, 1 / 64],
  })
}
test('A16 / repeat versus open texture / calibrated seam, grain area and crack length', () => {
  const stripe = plane((x) => Number(x === 0) * 0.25, 'repeat')
  const zero = materialPattern(
    plane(() => 0, 'repeat'),
    { kind: 'tiling' },
  )
  const seam = materialPattern(stripe, { kind: 'tiling' })
  const periodic = materialPattern(
    plane((x) => Number(x % 8 < 4), 'repeat'),
    { kind: 'tiling' },
  )
  for (const result of [zero, seam, periodic]) assert.equal(result.state, 'ok')
  assert.ok(
    zero.state === 'ok' &&
      zero.kind === 'tiling' &&
      seam.state === 'ok' &&
      seam.kind === 'tiling' &&
      periodic.state === 'ok' &&
      periodic.kind === 'tiling',
  )
  assert.equal(zero.seam.x.boundary, 0)
  assert.equal(seam.seam.x.boundary, 0.25)
  assert.equal(seam.seam.x.gradient, 16)
  assert.equal(seam.seam.x.interior, 0.25 / 63)
  assert.equal(seam.seam.x.ratio, 63)
  assert.deepEqual(zero.pitchM, [null, null])
  assert.deepEqual(periodic.pitchM, [8 / 64, null])
  assert.deepEqual(
    materialPattern(
      plane(() => 0),
      { kind: 'tiling' },
    ),
    { state: 'need', reason: 'repeat' },
  )
  assert.deepEqual(materialPattern(stripe, { kind: 'cracks', threshold: 0.1 }), {
    state: 'need',
    reason: 'periodicSkeleton',
  })
  for (const tee of [false, true]) {
    const g = plane((x, y) =>
      Number(
        tee
          ? (y === 32 && x >= 24 && x <= 40) || (x === 32 && y >= 24 && y < 32)
          : y === 32 && x >= 20 && x <= 44,
      ),
    )
    const grains = materialPattern(g, { kind: 'grains', threshold: 0.5, connectivity: 8 })
    assert.ok(grains.state === 'ok' && grains.kind === 'grains')
    assert.deepEqual(grains.areaM2, [25 / 4096])
    assert.deepEqual(grains.diameterM, [2 * Math.sqrt(25 / (4096 * Math.PI))])
    const cracks = materialPattern(g, { kind: 'cracks', threshold: 0.5 })
    assert.ok(cracks.state === 'ok' && cracks.kind === 'cracks')
    assert.equal(cracks.lengthM, 24 / 64)
    assert.equal(cracks.branches, Number(tee))
    assert.equal(cracks.cycles, 0)
  }
  console.log(
    JSON.stringify({
      test: 'A16',
      seam: seam.seam.x,
      pitchM: periodic.pitchM,
      grainM2: 25 / 4096,
      lengthM: 24 / 64,
    }),
  )
})

test('A16 / tangent frame / signed azimuth, pole mass and fractional coverage', () => {
  const surface: MaterialObservation = {
    samples: { width: 2, height: 2, extentM: [2, 2], normal: [0, 0.8, 0.6, 0, 0, 1, 0, 0, 1, 0, 0, 1] },
    coverage: [0.5, 1, 1, 0],
    commit: 'frame',
    boundary: 'valid',
    normalY: 'up',
  }
  const a = materialNormalDistribution(surface, 4, 1)
  const b = materialNormalDistribution({ ...surface, normalY: 'down' }, 4, 1)
  assert.ok(a.state === 'ok' && b.state === 'ok')
  assert.equal(a.poleM2, 2)
  assert.deepEqual([...a.massM2], [0, 0.5, 0, 0])
  assert.deepEqual([...b.massM2], [0, 0, 0, 0.5])
  assert.deepEqual(
    materialPattern(channel(surface, 'normalY'), { kind: 'grains', threshold: 0.1, connectivity: 4 }),
    { state: 'need', reason: 'coverage' },
  )
  assert.throws(() => materialNormalDistribution({ ...surface, coverage: [0, 1, 1, 1.5] }, 4, 1))
})

test('A16 / PH04 / one profile with registered channels, validity-dependent cuts and missing conventions', async () => {
  const { reference: r } = materialFixture()
  const compiled = analysis.compile(analysis.request(analysis.contrast()))
  assert.ok(compiled.ok)
  const sample = async (surface: MaterialObservation, role: 'roughness' | 'normalY' | 'luminance') => {
    const result = await analysis.execute(compiled.value, bind(surface, role))
    assert.ok(result.ok)
    assert.equal(result.value.features.contrast.state, 'ok')
    return result.value.features.contrast
  }
  const nr = await sample(r, 'normalY')
  const y = await sample(r, 'luminance')
  const rough = await sample(r, 'roughness')
  assert.deepEqual(y.cutM, rough.cutM)
  assert.deepEqual(nr.cutM, y.cutM)
  assert.ok(Math.abs(y.value! - 0.0267425067836512) < 1e-9)
  assert.ok(Math.abs(rough.value! + 0.004960616429646847) < 1e-9)
  const h = r.samples.heightM!
  const keep = Uint8Array.from(h, (v) => Number(v > rough.cutM![0]))
  const clipped = { ...r, validity: { roughness: keep } }
  const reduced = await sample(clipped, 'roughness')
  const ranked = Array.from(h)
    .filter((_, i) => keep[i])
    .sort((a, b) => a - b)
  assert.equal(reduced.n, ranked.length)
  assert.equal(reduced.n, 16384 - 3276)
  const k = Math.floor(reduced.n / 5)
  assert.deepEqual(reduced.cutM, [ranked[k - 1], ranked[ranked.length - k]])
  assert.notDeepEqual(reduced.cutM, rough.cutM)
  assert.deepEqual((await sample(clipped, 'normalY')).cutM, nr.cutM)
  assert.equal((await sample({ ...r, normalY: 'down' }, 'normalY')).value, -nr.value!)
  assert.deepEqual(materialSpatialSource({ ...r, datum: undefined }, 'height'), {
    state: 'need',
    reason: 'heightDatum',
  })
  assert.deepEqual(materialSpatialSource({ ...r, normalY: undefined }, 'normalY'), {
    state: 'need',
    reason: 'normalAxis',
  })
  assert.deepEqual(materialSpatialSource({ ...r, colorEncoding: undefined }, 'luminance'), {
    state: 'need',
    reason: 'colorTransfer',
  })
  assert.deepEqual(
    materialSpatialSource({ ...r, samples: { ...r.samples, extentM: undefined } }, 'height'),
    { state: 'need', reason: 'coordinates' },
  )
  assert.equal(
    channel({ ...r, evidence: { roughness: 'estimated' } }, 'roughness').channel.evidence,
    'estimated',
  )
  assert.equal(channel(r, 'roughness').channel.evidence, 'measured')
  assert.equal(channel(r, 'luminance').channel.evidence, 'derived')
  const normal = materialNormalDistribution(r, 8, 4)
  assert.ok(normal.state === 'ok')
  assert.equal(normal.poleM2 + normal.massM2.reduce((a, b) => a + b, 0), 4)
  const slope = materialPattern(channel(r, 'height'), { kind: 'slope', edges: [0, 0.5, 1, 10, 100] })
  assert.ok(slope.state === 'ok' && slope.kind === 'slope')
  assert.equal(
    slope.areaM2.mass.reduce((a, b) => a + b, 0),
    126 ** 2 / 4096,
  )
  assert.deepEqual(materialPattern(channel(r, 'metallic'), { kind: 'slope', edges: [0, 1] }), {
    state: 'need',
    reason: 'physicalHeight',
  })
  const m = channel(r, 'metallic')
  const p = analysis.compile(
    analysis.request(
      analysis.profile({
        metal: analysis.histogram(
          analysis.input('m', { quantity: 'ratio', unit: 'normalized' }),
          [0, 0.5, 1],
        ),
      }),
    ),
  )
  assert.ok(p.ok)
  const metal = await analysis.execute(p.value, { m })
  assert.ok(metal.ok)
  assert.deepEqual(metal.value.features.metal.distribution, [4, 0])
  const variation = materialPattern(channel(r, 'roughness'), { kind: 'variation', offsetM: [1 / 64, 0] })
  assert.ok(variation.state === 'ok' && variation.kind === 'variation')
  let squares = 0
  const map = r.samples.roughness!
  for (let i = 0; i < map.length; i++) if (i % 128 < 127) squares += (map[i + 1] - map[i]) ** 2
  assert.equal(variation.count, 128 * 127)
  assert.ok(Math.abs(variation.variogram! - squares / (2 * variation.count)) < 1e-9)
  console.log(
    JSON.stringify({
      test: 'A16',
      plan: compiled.value.profileKey,
      rough,
      y,
      nr,
      reduced,
      variation,
      slope: slope.areaM2,
    }),
  )
})
