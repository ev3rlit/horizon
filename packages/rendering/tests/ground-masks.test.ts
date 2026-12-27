import assert from 'node:assert/strict'
import test from 'node:test'
import type { Result } from '../src/engine'
import * as f from '../src/features'
import {
  deriveGroundMasks,
  groundMaskChannels,
  groundMaskDocument,
  type GroundMaskRanges,
} from '../src/features/ground-masks'
import { defineMaterial, layer, mapping, mask, surface, texture } from '../src/features/material'
import { compileScatter } from '../src/features/scatter'
import { lookAt, sceneData, sceneHost } from '../src/host'
import { render } from '../src/index'
import { validateSourceContracts } from '../src/ir/semantics'
import { codeOf, run, setup, world } from './host-kit'

const grid = { columns: 9, rows: 9, spacing: 1, origin: [-4, -4] } as const
const make = (sample: (x: number, z: number) => number) =>
  f.createRaster(
    grid,
    Float32Array.from({ length: 81 }, (_, i) => sample((i % 9) - 4, Math.floor(i / 9) - 4)),
  )
const ranges: GroundMaskRanges = { slope: [0, 2], curvature: [-4, 4], wetness: [6, 8] }
function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} vs ${expected}`)
const wet = (r: f.Raster, x: number, z: number) =>
  f.sampleRaster(r, x, z, { channel: groundMaskChannels.wetness })

test('the logarithmic topographic index is normalized and clamped before moisture is applied', () => {
  // A symmetric summit receives no flow and has zero central slope. Area 1 m², slope floor 0.001.
  const bed = make((x, z) => -1 - Math.hypot(x, z))
  const potential = take(deriveGroundMasks({ bed }, ranges))
  const index = Math.log(1000)
  near(wet(potential, 0, 0), (index - 6) / 2)
  const moisture = make((x) => (x + 4) / 8)
  const sediment = make((_, z) => z + 4)
  const mixed = take(deriveGroundMasks({ bed, moisture, sediment }, { ...ranges, sediment: [2, 6] }))
  assert.equal(mixed.channels, 4)
  near(wet(mixed, 0, 0), ((index - 6) / 2) * 0.5)
  const clamped = take(deriveGroundMasks({ bed, moisture }, { ...ranges, wetness: [0, 1] }))
  near(wet(clamped, 0, 0), 0.5)
  assert.equal(wet(take(deriveGroundMasks({ bed }, { ...ranges, wetness: [9, 10] })), 0, 0), 0)
  const load = (r: f.Raster, z: number) =>
    f.sampleRaster(r, 0, z, { channel: groundMaskChannels.sediment })
  assert.deepEqual(
    [-4, 0, 4].map((z) => load(mixed, z)),
    [0, 0.5, 1],
  )
  assert.equal(load(potential, 4), 0)
  assert.ok(mixed.data.every((v) => v >= 0 && v <= 1))
})

test('slope in rise/run and signed curvature become independent normalized channels', () => {
  for (const direction of [-1, 1]) {
    const bed = make((x) => (direction * x * x) / 2)
    const raster = take(deriveGroundMasks({ bed }, ranges))
    const slope = (x: number) => f.sampleRaster(raster, x, 0, { channel: groundMaskChannels.slope })
    assert.deepEqual([0, 1, 3].map(slope), [0, 0.5, 1])
    near(f.sampleRaster(raster, 0, 0, { channel: groundMaskChannels.curvature }), (4 + direction) / 8)
  }
})

test('mask inputs reject invalid intervals, misregistered grids, channels and samples', () => {
  const bed = make(() => 0)
  const valid = make(() => 0.25)
  const reject = (r: Result<f.Raster>) => {
    if (r.ok) assert.fail('Expected rejection')
    assert.equal(r.error.code, 'render.groundMask')
  }
  for (const change of [
    { curvature: [2, 1] },
    { wetness: [0, 0] },
    { slope: [-1, 2] },
    { curvature: [1, Infinity] },
    { wetness: [-Number.MAX_VALUE, Number.MAX_VALUE] },
    { sediment: [0, 1] },
  ] satisfies Partial<GroundMaskRanges>[])
    reject(deriveGroundMasks({ bed }, { ...ranges, ...change }))
  for (const moisture of [
    f.createRaster({ ...grid, origin: [-4, -4.01] }),
    f.createRaster({ ...grid, spacing: 2 }),
    f.createRaster({ ...grid, rows: 8 }),
    f.packRasters([valid, valid]),
    make(() => -1),
    make(() => 1.001),
    make(() => NaN),
  ])
    reject(deriveGroundMasks({ bed, moisture }, ranges))
  reject(deriveGroundMasks({ bed, sediment: valid }, ranges))
  reject(deriveGroundMasks({ bed, sediment: make(() => -1) }, { ...ranges, sediment: [0, 1] }))
  reject(deriveGroundMasks({ bed: make(() => Infinity) }, ranges))
  assert.throws(() => groundMaskDocument([1, 9]), codeOf('render.groundMask'))
})

function shore() {
  const taps = mapping.triplanar({ size: 1.5, sharpness: 5 })
  const basalt = surface.of({
    roughness: texture.channel('metallicRoughness', 'g', taps, 0.75),
    slope: texture.slope(taps),
  })
  const sand = surface.of({ roughness: 0.9 })
  const dry = surface.layers(
    sand,
    layer(basalt, mask.slot('ground.slope')),
    layer(sand, mask.add(mask.slot('ground.curvature'), mask.slot('ground.sediment'))),
  )
  const wet = surface.wet(dry, mask.slot('environment.wetness'))
  return render.define(
    'shore',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.geometry({ occlusion: false }),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.terrain({ size: [9, 9], quads: 8 }),
    groundMaskDocument([9, 9]),
    f.terrainMaterial(defineMaterial('soil', wet)),
    defineMaterial('pebble', wet),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
}

for (const compute of [true, false])
  test(`terrain and scattered meshes share one projected mask raster (compute=${compute})`, async () => {
    const bed = make(() => 0)
    const moisture = make((x) => (x + 4) / 8)
    const masks = take(deriveGroundMasks({ bed, moisture }, { ...ranges, wetness: [0, 1] }))
    const scatter = take(
      compileScatter({
        id: 'stones',
        revision: 1,
        mesh: 'box',
        surface: 'left',
        seed: 71,
        spacing: 1,
        moisture: [0.5, 1],
      }),
    )
    const instances = take(
      scatter.place(
        { minX: -3, minZ: -3, maxX: 3, maxZ: 3 },
        {
          ground: f.groundOf(bed),
          moisture: (x, z) => wet(masks, x, z),
        },
      ),
    )
    assert.equal(instances.length, 18)
    assert.ok(instances.every((p) => p.position[0] >= 0))
    const fields = f.fieldHost({ rasters: { 'terrain.heights': bed, 'ground.masks': masks } })
    let checked = 0
    const { renderer, device, work, view } = setup({
      recording: { compute },
      modules: [
        sceneHost(),
        f.terrainHost({ material: 'soil' }),
        {
          ...fields,
          operations: {
            ...fields.operations,
            'field.upload': (ctx) => {
              fields.operations!['field.upload'](ctx)
              if (!ctx.running!.pass.writes?.some((w) => w.resource === 'ground.masks')) return
              const sampler = f.hostField(ctx, 'environment.wetness')!
              assert.deepEqual([sampler.width, sampler.unit, sampler.range], [1, 'normalized', [0, 1]])
              for (const {
                position: [x, , z],
              } of instances)
                for (const y of [-20, 15]) near(sampler.at(x, y, z) as number, wet(masks, x, z))
              checked++
            },
          },
        },
      ],
    })
    try {
      const document = shore()
      validateSourceContracts(document)
      const main = await view({
        document,
        world: world('shore', { instances, surfaces: [{ id: 'left', program: 'pebble' }] }),
        camera: { position: [0, 2, 5], rotation: lookAt([0, 2, 5], [0, 0, 0]), near: 0.04, fov: 1 },
      })
      run(main)
      assert.equal(checked, 1)
      for (const id of ['terrain.draw', 'geometry.draw']) {
        const [draw] = work(id)
        assert.ok(draw.kind === 'raster')
        assert.ok(draw.batches.length > 0)
      }
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })
