import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  combine,
  statistics,
  slopeMoments,
  specularAA,
  shade,
  ndf,
  glint,
  detailNormal,
  detailTexture,
  microBands,
  chooseAppearance,
  filter,
  displacedMoments,
  prefilter,
} from '../src/far/surface'

test('T7: slope moments distinguish axes and correlate diagonal slopes', () => {
  const moments = (x: number, y: number) => combine([slopeMoments([x, y]), slopeMoments([-x, -y])])
  const a = statistics(moments(1, 0)),
    b = statistics(moments(0, 1))
  assert.deepEqual(a.mean, b.mean)
  assert.deepEqual(a.covariance, [1, 0, 0])
  assert.deepEqual(b.covariance, [0, 0, 1])
  assert.equal(statistics(moments(1, 1)).angle, Math.PI / 4)
  const lobe = specularAA(0.35, { kind: 'slopeMoments', moments: moments(0.3, 0) })
  assert.ok(ndf([0.6, 0, 0.8], lobe) > ndf([0, 0.6, 0.8], lobe))
  assert.equal(specularAA(0.5, { kind: 'length', strength: 1, size: 1 }).alphaX, 0.25)
  assert.ok(specularAA(0.5, { kind: 'length', strength: 1, size: 0.6 }).alphaX > 0.25)
  assert.throws(() => statistics({ mass: 1, sum: [0, 0], outer: [1, 2, 1] }))
  assert.throws(() =>
    detailNormal(
      [0, 0, -1],
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
    ),
  )
  assert.deepEqual(
    detailNormal(
      [1, 1, 1],
      [
        [1, 0, 0],
        [0, -1, 0],
        [0, 0, 1],
      ],
      [2, 1],
    ),
    [-0.5, 1],
  )
})

test('T7: projected GGX mass and glint energy stay normalized across rotation', () => {
  const lobe = { alphaX: 0.35, alphaY: 0.6, angle: 0.5 }
  let integrated = 0,
    energy = 0
  for (let i = 0; i < 256; i++)
    for (let j = 0; j < 128; j++) {
      const z = (i + 0.5) / 256,
        r = Math.sqrt(1 - z * z),
        phi = (Math.PI * 2 * j) / 128
      const dir = [r * Math.cos(phi), r * Math.sin(phi), z] as const
      integrated += (ndf(dir, lobe) * z * 2 * Math.PI) / (256 * 128)
      energy += (shade(dir, [0, 0, 1], lobe, [1, 1, 1], 1)[0] * 2 * Math.PI) / (256 * 128)
    }
  assert.ok(Math.abs(integrated - 1) < 0.001)
  assert.ok(energy > 0 && energy <= 1)
  for (const amount of [0, 0.5, 1]) {
    const mean =
      Array.from({ length: 64 }, (_, i) => glint(amount, 0.125, (i + 0.5) / 64)).reduce(
        (a, b) => a + b,
      ) / 64
    assert.equal(mean, 1)
  }
})
test('T7: representation reduces compatible layers and moves unresolved bands into roughness', () => {
  const leaf = {
    key: 'leaf',
    linear: [1, 1, 1] as const,
    roughness: 0.35,
    slope: [0, 1] as const,
    weight: 0.5,
  }
  assert.equal(prefilter([leaf, { ...leaf, key: 'bark' }]).kind, 'mixture')
  assert.equal(prefilter([leaf, { ...leaf, key: 'bark' }, { ...leaf, key: 'snow' }]).kind, 'direct')
  const c = [{ wave: [1, 0] as const, phase: 0, amplitude: 0.2 }]
  const near = microBands([0.25, 0], 0.1, c),
    far = microBands([0.25, 0], 1, c)
  assert.equal(near.offset, 0.2)
  assert.equal(far.offset, 0)
  assert.equal(statistics(near.residual).major, 0)
  assert.ok(statistics(far.residual).major > 0)
  assert.ok(displacedMoments([0, 1, 0, 0], 1, 0.1).masking > 0)
  assert.equal(displacedMoments([0, 1, 0, 0], 1, Math.PI / 2).masking, 0)
})
test('T7: elongated footprints split instead of dropping taps, sRGB is linearized first', () => {
  const projection = chooseAppearance([64, 0], [0, 2], 6)
  assert.equal(projection.level, 1)
  const batches = [...filter([0, 0], projection)]
  assert.equal(batches.length, 2)
  assert.equal(
    batches.flat().reduce((n, s) => n + s.weight, 0),
    1,
  )
  assert.deepEqual(
    detailTexture([
      { srgb: [0, 0, 0], weight: 1 },
      { srgb: [1, 1, 1], weight: 1 },
    ]),
    [0.5, 0.5, 0.5],
  )
})
