import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  materialOpticalMedium,
  compileMaterialTransfer,
  materialTransferPixel,
  materialTransferSchema,
  diffuseMaterialLight,
  type MaterialTransfer,
  type MaterialScatterSite,
} from '../src/features/material'

const almost = (actual: number, expected: number, tolerance = 1e-7) =>
  assert.ok(Math.abs(actual - expected) < tolerance, actual + ' vs ' + expected)
const conductor = materialOpticalMedium({
  kind: 'conductor',
  points: [
    [400, 1, 4],
    [500, 2, 3],
    [700, 3, 1],
  ],
})
function coupon(material: MaterialTransfer['regions'][number]['material']): MaterialTransfer {
  return {
    version: 1,
    albedo: [0.2, 0.2, 0.2],
    layers: [],
    regions: [
      {
        id: 'glass',
        centerM: [0, 0, 0],
        shape: { kind: 'slab', thicknessM: 0.01, normal: [0, 0, 1] },
        material,
      },
    ],
  }
}
test('a measured conductor interpolates n and k before applying the normal incidence Fresnel equation', () => {
  const solve = compileMaterialTransfer(coupon(conductor))
  const result = solve({ wavelengthsNm: [480, 500, 620] })
  for (const [i, [n, k]] of [
    [1.8, 3.2],
    [2, 3],
    [2.6, 1.8],
  ].entries()) {
    const reference = ((n - 1) ** 2 + k * k) / ((n + 1) ** 2 + k * k)
    almost(result[i].reflected, reference)
    almost(result[i].transmitted, 0)
    almost(result[i].absorbed, 1 - reference)
  }
  assert.throws(() => solve({ wavelengthsNm: [421] }))
  assert.throws(() => solve({ wavelengthsNm: [] }))
  assert.throws(() => solve({ wavelengthsNm: Array(257).fill(500) }))
  assert.equal(materialTransferSchema.safeParse(coupon({ ...conductor, ior: [1, 1, 1] })).success, false)
  assert.throws(() =>
    materialOpticalMedium({
      kind: 'conductor',
      points: [
        [410, 2, 1],
        [430, 3, 2],
        [430, 2, 1],
        [700, 2, 1],
      ],
    }),
  )
  assert.throws(() =>
    materialOpticalMedium({
      kind: 'conductor',
      points: [
        [410, 2, 1],
        [700, 2, 0],
      ],
    }),
  )
  assert.throws(() =>
    materialOpticalMedium({
      kind: 'dielectric',
      points: [
        [430, 2, 0],
        [600, 2, 0],
      ],
    }),
  )
})

test('a matched-index absorbing volume follows the Beer law at user wavelengths and oblique angles', () => {
  const k = 0.000001
  const medium = materialOpticalMedium({
    kind: 'dielectric',
    points: [
      [400, 1, k],
      [700, 1, k],
    ],
  })
  const solve = compileMaterialTransfer(coupon(medium))
  for (const degrees of [0, 30, 60]) {
    const theta = (Math.PI * degrees) / 180
    const paths = solve({ wavelengthsNm: [441, 517, 633], direction: [Math.tan(theta), 0, -1] })
    for (const ray of paths) {
      const t = Math.exp((-4 * Math.PI * k * 0.01) / (ray.wavelengthNm * 1e-9 * Math.cos(theta)))
      almost(ray.transmitted, t)
      almost(ray.reflected, 0)
      almost(ray.absorbed, 1 - t)
    }
  }
})

test('a projection can account for the screen and the environment separately without changing the incidence ledger', () => {
  const spec = coupon({ ior: [1.5, 1.5, 1.5] })
  const paths = compileMaterialTransfer(spec)()
  const params = {
    backgroundZM: 1,
    incidentXYM: [0, 0],
    pixelM: 0.0002,
    reflection: [1, 1, 1],
    diffusion: [0, 0, 0],
    roughness: 0.1,
  } as const
  assert.throws(() => materialTransferPixel(paths, params))
  const pixel = materialTransferPixel(paths, { ...params, projection: 'screen' })
  almost(pixel.channel[0][2], paths[0].reflected)
  almost(pixel.light[0], paths[0].transmitted)
  almost(pixel.channel[0][2] + pixel.light[0], 1)
  assert.throws(() =>
    materialTransferPixel(paths, { ...params, projection: 'screen', backgroundZM: NaN }),
  )
})

test('backlit thin wax transfers light only through an interior segment on the same island', () => {
  const sites: MaterialScatterSite[] = [
    { island: 'wax', normal: [0, 0, 1], positionM: [0, 0, 0], areaM2: 1e-6, incoming: 1 },
    { island: 'wax', normal: [0, 0, -1], positionM: [0, 0, -0.001], areaM2: 1e-6, incoming: 0 },
    { island: 'wax', normal: [0, 0, -1], positionM: [0, 0, 0.001], areaM2: 1e-6, incoming: 0 },
    { island: 'skin', normal: [0, 0, -1], positionM: [0, 0, -0.001], areaM2: 1e-6, incoming: 0 },
  ]
  assert.deepEqual([...diffuseMaterialLight(sites, 0.001)], [1, 0, 0, 0])
  const glow = diffuseMaterialLight(sites, 0.001, 0.004, 1)
  almost(glow[1], 1 / (1 + Math.E))
  almost(glow[0] + glow[1], 1)
  almost(glow[2] + glow[3], 0)
  assert.ok(diffuseMaterialLight(sites, 0.0005, 0.004, 1)[1] < glow[1])
  assert.throws(() => diffuseMaterialLight(sites, 0.0005, 0.004, 1.1))
})
