import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compilePlan } from '../src/index'
import { setup, run } from './host-kit'
import { color, documentOf, pass, write, show, webgl, webgpu } from './graph-fixtures'
import { createRaster } from '../src/features/field'
import {
  evaluateMaterialTransfer as trace,
  compileMaterialTransfer,
  materialTransferSchema,
  materialGlassParameters,
  materialTransferPixel,
  materialTransferPass,
  materialTransferMaps,
  materialTransferSampler,
  surface,
  bakeMaterial,
  diffuseMaterialLight,
  moveMaterialBoundary,
  createSurfaceState,
  type MaterialTransfer,
} from '../src/features/material'

const slab: MaterialTransfer = {
  version: 1,
  albedo: [0.4, 0.3, 0.2],
  layers: [],
  regions: [
    {
      id: 'shell',
      centerM: [0, 0, 0],
      material: { ior: [1.5, 1.5, 1.5] },
      shape: { kind: 'slab', normal: [0, 0, 1], thicknessM: 0.01 },
    },
  ],
}
const shell = slab.regions[0]
const approx = (a: number, b: number, e = 1e-6) =>
  assert.ok(Math.abs(a - b) < e, a + ' differs from ' + b)

test('Plane-parallel plate obeys analytic Fresnel, internal reflection sum and Snell displacement', () => {
  const solve = compileMaterialTransfer(slab)
  for (const ray of solve()) {
    approx(ray.events[0].reflection, 0.04)
    approx(ray.transmitted, 0.96 ** 2 / (1 - 0.04 ** 2))
    approx(ray.reflected + ray.transmitted, 1)
    assert.ok(ray.remaining < 1e-6)
  }
  const angle = 0.64
  const direction = [Math.sin(angle), 0, -Math.cos(angle)] as const
  const out = solve({ direction })[0]
  const exit = out.exits.find((v) => v.weight > 0.5)!
  approx(exit.direction[0], direction[0])
  approx(exit.atM[0] - 0.995 * Math.tan(angle), 0.01 * Math.tan(Math.asin(direction[0] / 1.5)))
  assert.deepEqual(materialGlassParameters(slab), [1, 0.01, 1.5, 0, 0, 0, 0, 0])
  assert.throws(() => materialGlassParameters({ ...slab, roughness: 0.6 }))
  const short = solve({ maxDepth: 1 })[0]
  assert.equal(short.remaining, 1)
  assert.equal(short.absorbed, 0)
  const oblique = solve({ direction: [Math.sin(1.3), 0, -Math.cos(1.3)] })[0]
  assert.ok(oblique.reflected > 0.2 && oblique.transmitted < 0.8)
})

test('A totally reflected ray never changes medium or converts the path limit to absorption', () => {
  const p = trace(slab, { originM: [0, 0, 0], direction: [0.8, 0, -0.6], maxDepth: 8 })[0]
  assert.equal(p.events.length, 8)
  assert.ok(p.events.every((e) => e.totalInternal && e.from === 'shell' && e.transmitted === null))
  assert.equal(p.remaining, 1)
  assert.equal(p.absorbed, 0)
  assert.throws(() => trace(slab, { direction: [0, 0, 0] }))
  assert.throws(() => trace(slab, { maxPaths: 0 }))
  assert.equal(materialTransferSchema.safeParse({ ...slab, regions: [shell, shell] }).success, false)
  assert.equal(
    materialTransferSchema.safeParse({
      ...slab,
      layers: [{ kind: 'anisotropic', axis: [0, 0], weight: 0.6, roughness: 0.3 }],
    }).success,
    false,
  )
})

test('A conductor uses complex optical constants, including a true zero thickness film limit', () => {
  const conductor = { ior: [0.42, 0.42, 0.42], extinction: [2, 2, 2] } as const
  const solve = (thicknessNm?: number) =>
    trace({
      ...slab,
      regions: [
        {
          ...shell,
          material: {
            ...conductor,
            ...(thicknessNm !== undefined ? { film: { thicknessNm, ior: 1.7 } } : {}),
          },
        },
      ],
    })
  const base = solve()
  assert.deepEqual(base, solve(0))
  approx(base[0].reflected, ((1 - 0.42) ** 2 + 4) / ((1 + 0.42) ** 2 + 4))
  assert.equal(base[0].transmitted, 0)
  const coated = trace({ ...slab, regions: [{ ...shell, material: conductor }] }, { metallic: 0.25 })[0]
  approx(coated.reflected, 0.25 * base[0].reflected + 0.75 * slab.albedo[0])
  const film = solve(87)
  assert.notEqual(film[0].reflected, film[2].reflected)
})

test('Single scattering is separated from direct transmission and the passive ray budget', () => {
  const path = trace(
    {
      ...slab,
      regions: [
        {
          ...shell,
          material: { ior: [1, 1, 1], absorptionPerM: [20, 0, 0], scatteringPerM: [80, 0, 0] },
        },
      ],
    },
    { incident: [4 * Math.PI, 0, 0] },
  )
  approx(path[0].transmitted, Math.exp(-1))
  approx(path[0].inScattered, 0.8 * (1 - Math.exp(-1)))
  approx(path[0].absorbed, 0.2 * (1 - Math.exp(-1)))
  approx(path[1].transmitted, 1)
})

test('Spatial diffusion preserves reserved energy on the same visible island', () => {
  const s = { island: 'front', positionM: [0, 0, 0], areaM2: 1, normal: [0, 0, 1], incoming: 1 } as const
  const other = { ...s, incoming: 0 }
  const result = diffuseMaterialLight(
    [
      s,
      { ...other, positionM: [0.001, 0, 0], areaM2: 2 },
      { ...other, island: 'back' },
      { ...other, normal: [0, 0, -1] },
      { ...other, visible: false },
    ],
    0.001,
  )
  approx(result[0], 1 / (1 + 2 / Math.E))
  approx(result[0] + result[1], 1)
  assert.deepEqual([...result.slice(2)], [0, 0, 0])
  assert.throws(() => diffuseMaterialLight([{ ...s, normal: [0, 0, 0] }], 0.001))
})

test('A committed density or wave input drives geometry without another update or another clock', () => {
  const density = { ...slab, motion: 'density' } as const
  const state = createSurfaceState(
    createRaster({ origin: [0, 0], spacing: 1, columns: 2, rows: 2 }, new Float32Array([0, 3, 2, 1])),
    { seed: 7 },
  )
  const dry = moveMaterialBoundary(density, 'shell', { kind: 'density', state, cell: 0, kgPerM3: 1000 })
  assert.equal(dry.regions.length, 0)
  const wet = moveMaterialBoundary(density, 'shell', { kind: 'density', state, cell: 1, kgPerM3: 1000 })
  approx(materialGlassParameters(wet)[1], 0.003)
  assert.equal(state.tick, 0)
  const wave = moveMaterialBoundary({ ...slab, motion: 'wave' }, 'shell', {
    kind: 'wave',
    water: { height: () => 0.1, normal: () => [0.6, 0.8, 0] },
    x: 1,
    z: 2,
    floorM: -0.2,
  })
  const e = trace(wave)[0].events[0]
  approx(e.atM[2], 0.1)
  assert.ok(e.transmitted && Math.abs(e.transmitted[0]) > 0.1)
  assert.throws(() => moveMaterialBoundary(slab, 'shell', { kind: 'level', levelM: 0 }))
})

test('Projection has a roughness footprint, rejects unresolved paths, and compiles and submits to both recording backends', async () => {
  const input = {
    backgroundZM: -0.1,
    pixelM: 0.0005,
    incidentXYM: [0, 0],
    reflection: [1, 1, 1],
    diffusion: [0, 0, 0],
    roughness: 0.6,
  } as const
  const pixel = materialTransferPixel(trace(slab), input)
  assert.ok(pixel.channel[0][3] > 1)
  approx(pixel.channel[0][2] + pixel.light[0], 1)
  assert.throws(() => materialTransferPixel(trace(slab, { maxDepth: 1 }), input))
  const channels = ['redMap', 'greenMap', 'blueMap'] as const
  const data = [
    ['background', [1, 1, 1, 1]],
    ['lit', pixel.light],
    ...channels.map((c, i) => [c, pixel.channel[i]] as const),
  ] as const
  const doc = documentOf(
    ...data.flatMap(([id, value]) => [
      color(id),
      pass.image('fill.' + id, {
        writes: [write(id, { as: 'filled' })],
        program:
          'fn kernel(id: vec3u) -> Out {return Out(vec4f(' +
          value.map((v) => v.toFixed(8)).join(', ') +
          '));}',
      }),
    ]),
    color('result'),
    materialTransferPass('resolve.boundaries', {
      background: 'background',
      channels,
      light: 'lit',
      output: 'result',
    }),
    show('result'),
  )
  for (const profile of [webgl, webgpu]) {
    const plan = compilePlan(doc, profile)
    assert.ok(JSON.stringify(plan).includes('resolve.boundaries'))
    const kit = setup({ recording: { capabilities: profile, compute: profile === webgpu } })
    try {
      const view = await kit.view({ document: doc })
      run(view)
      assert.equal(kit.work('resolve.boundaries').length, 1)
      view.dispose()
      assert.deepEqual(kit.device.live, [])
    } finally {
      kit.renderer.dispose()
      kit.device.dispose()
    }
  }
})
test('Baked exposure, coverage and reflected radiance stay independent in a bounded four-map upload', () => {
  const coating = surface.of({ color: [0.41, 0.11, 0.08], roughness: 0.25, metallic: 0.3, alpha: 0.37 })
  const tile = bakeMaterial(coating, { width: 2, height: 2, extentM: [0.12, 0.12] })
  const material = { ior: [0.42, 0.42, 0.42], extinction: [2, 2, 2] } as const
  const sample = materialTransferSampler({ ...slab, regions: [{ ...shell, material }] }, tile)
  const { paths, coverage, roughness } = sample(0)
  const r = ((1 - 0.42) ** 2 + 4) / ((1 + 0.42) ** 2 + 4)
  approx(paths[0].reflected, 0.3 * r + 0.7 * 0.41)
  approx(coverage, 0.37)
  approx(roughness, 0.25)
  const projection = {
    backgroundZM: -0.2,
    pixelM: 0.001,
    incidentXYM: [0, 0],
    diffusion: [0, 0, 0],
    reflection: [1, 1, 1],
    roughness,
    coverage,
  } as const
  const pixel = materialTransferPixel(paths, projection)
  const pixels = Array(4).fill(pixel)
  const maps = materialTransferMaps(2, 2, pixels, 256)
  assert.equal(maps.length, 4)
  approx(maps[0].data[2], 0)
  approx(maps[3].data[0], paths[0].reflected)
  approx(maps[3].data[3], coverage)
  assert.throws(() => materialTransferMaps(2, 2, pixels, 255))
  assert.throws(() => materialTransferMaps(2, 2, pixels.slice(1)))
  assert.throws(() => materialTransferPixel(paths, { ...projection, diffusion: [-1, 1, 1] }))
})
