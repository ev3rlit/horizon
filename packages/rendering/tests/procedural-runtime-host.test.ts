import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup, run, world, uniformsOf } from './host-kit'
import { createRecordingDevice } from '../src/device/recording'
import { sceneData, sceneHost } from '../src/host'
import {
  geometry,
  surfaces,
  frame,
  environmentSlots,
  bilinearResolve,
  simpleToneMap,
  present,
} from '../src/features'
import { defineMaterial, surface, field, createMaterialPageHost } from '../src/features/material'
import { inputName } from '../src/features/material/node'
import { render } from '../src/index'
import {
  createSurfaceState,
  advanceSurfaceState,
  surfaceStateField,
} from '../src/features/material/runtime'
import { createRaster, fieldHost, gridOf } from '../src/features/field'
import { slideErosion, waterErosion } from '../src/features/terrain/erosion'

const config = {
  surface: surface.of({ roughness: field.input('bake.level') }),
  extentM: [1, 1] as const,
  coarsest: 1,
  interior: 4,
  border: 1,
  edge: 'repeat' as const,
  budgetBytes: 65536,
  maxPages: 3,
  tickInput: 'bake.tick',
}

test('Two views share uploaded pages and rain uniforms without pipeline rebuilds on either backend', async (t) => {
  for (const compute of [true, false]) {
    let distant = false
    const atlas = createMaterialPageHost('study.pages', {
      ...config,
      projection: (c) => ({
        uv: c.renderSize[0] === 64 ? [0, 0, 0.5, 0.5] : [0.5, 0.5, 1, 1],
        pixels: distant ? [1, 1] : c.renderSize,
      }),
    })
    assert.equal(atlas.capacity, 3)
    assert.ok(atlas.bytes <= config.budgetBytes)
    const wet = surface.wet(atlas.surface, field.input('study.rain'))
    const document = render.define(
      'study',
      sceneData({ textureSize: 64 }),
      frame(),
      environmentSlots(),
      surfaces(),
      geometry(),
      bilinearResolve(),
      simpleToneMap(),
      present(),
      atlas.feature,
      defineMaterial('red', wet),
      defineMaterial('blue', wet),
    )
    let rain = 0,
      tick = 0,
      level = 0.3
    const replacement = createRecordingDevice({ compute })
    const kit = setup({
      recover: async () => replacement,
      recording: { compute },
      modules: [
        sceneHost(),
        atlas.host,
        {
          id: 'controls',
          inputs: {
            'study.rain': () => rain,
            'bake.tick': () => tick,
            'bake.level': () => level,
          },
        },
      ],
    })
    try {
      const shared = world()
      const a = await kit.view({ document, id: 'left', world: shared })
      const b = await kit.view({ document, id: 'right', world: shared, size: [32, 32] })
      const pipelines = kit.all('createPipeline').length
      const generated: number[] = []
      for (const v of [0, 0.5, 1]) {
        rain = v
        for (const view of [a, b]) {
          run(view, 1, tick)
          const draw = kit.work(compute ? 'geometry.drawEarly' : 'geometry.draw').at(-1)!
          assert.deepEqual(uniformsOf(draw)[inputName('study.rain')], [rain])
          generated.push(view.inspect().metrics['render.material.pages.generated'] ?? 0)
        }
        tick++
      }
      assert.deepEqual(generated, [2, 1, 0, 0, 0, 0])
      assert.equal(kit.all('createPipeline').length, pipelines)
      const writes = kit.all('writeTexture').filter((call) => call.to.texture.includes('study.pages'))
      assert.deepEqual(
        writes.map((call) => call.bytes),
        [...Array(8).fill(288), 32, ...Array(4).fill(288), 32],
      )
      assert.ok([writes[8], writes[13]].every((call) => call.to.texture.includes('study.pages.table')))
      // Previously resident fine data cannot override a distant view's chosen mip.
      distant = true
      run(a, 1, tick)
      assert.equal(a.inspect().metrics['render.material.pages.generated'] ?? 0, 0)
      const remapped = kit.all('writeTexture').filter((call) => call.to.texture.includes('study.pages'))
      assert.equal(remapped.length, writes.length + 1)
      assert.ok(remapped.at(-1)!.to.texture.includes('study.pages.table'))
      distant = false
      tick++
      level = 0.8
      run(a, 1, tick)
      assert.equal(a.inspect().metrics['render.material.pages.generated'], 2)
      level = 0.1
      assert.throws(() => run(b, 1, tick), /committed material inputs/)
      level = 0.8
      tick++
      run(b, 1, tick)
      // Failed host operations invalidate storage, so the retry must restore both bundles.
      assert.equal(b.inspect().metrics['render.material.pages.generated'], 2)
      kit.device.lose('reset the atlas')
      run(a, 1, ++tick)
      await t.waitFor(
        () => {
          if (kit.renderer.device !== replacement || !a.plan || !b.plan)
            throw new Error('Waiting for the replacement device')
        },
        { timeout: 10000 },
      )
      run(a, 1, ++tick)
      assert.equal(a.inspect().metrics['render.material.pages.generated'], 2)
      assert.equal(a.deviceGeneration, 2)
      a.dispose()
      b.dispose()
      assert.deepEqual(replacement.live, [])
    } finally {
      kit.renderer.dispose()
      kit.device.dispose()
      replacement.dispose()
    }
  }
  assert.throws(() => createMaterialPageHost('tiny', { ...config, budgetBytes: 100 }))
})

test('Eroded ground feeds a committed wetness mask through the shared field host', async () => {
  const grid = gridOf({ size: [3, 3], spacing: 1 })
  const heights = createRaster(
    grid,
    Float32Array.from({ length: 16 }, (_, i) => (i === 5 ? 1 : 0)),
  )
  const loose = slideErosion(heights, { angle: 0.15, steps: 3 })
  assert.ok(loose.data[5] < 1)
  const basin = waterErosion(loose, {
    rain: 0.01,
    evaporation: 0.001,
    capacity: 0.3,
    dissolving: 0.1,
    settling: 0.05,
    seconds: 0.05,
    steps: 4,
  })
  const amount = createRaster(
    grid,
    basin.water.data.map((m) => m * 1000),
  )
  let state = createSurfaceState(amount)
  const field = surfaceStateField('coating.water', { read: () => state, capacity: 4, size: [4, 4] })
  const wet = surface.wet(surface.of({}), field.mask)
  const document = render.define(
    'coating',
    sceneData({ textureSize: 64 }),
    frame(),
    environmentSlots(),
    surfaces(),
    geometry(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    field.document,
    defineMaterial('red', wet),
    defineMaterial('blue', wet),
  )
  const kit = setup({ modules: [sceneHost(), fieldHost({ rasters: field.rasters })] })
  try {
    const shared = world()
    const a = await kit.view({ document, id: 'a', world: shared })
    const b = await kit.view({ document, id: 'b', world: shared })
    for (let i = 0; i < 3; i++) {
      if (i)
        state = advanceSurfaceState(state, {
          tick: i,
          dt: 1 / 60,
          capacity: 4,
          diffusion: 0.125,
          rain: 0.02,
        })
      const before = state.massKg
      run(a, 1, i)
      run(b, 1, i)
      assert.equal(a.inspect().metrics['render.field.uploaded'], 16)
      assert.equal(b.inspect().metrics['render.field.uploaded'] ?? 0, 0)
      assert.equal(state.massKg, before)
      assert.equal(state.tick, i)
    }
  } finally {
    kit.renderer.dispose()
    kit.device.dispose()
  }
})

test('incremental publications share one allowance across views and never mix input revisions', async () => {
  const atlas = createMaterialPageHost('study.pool', {
    ...config,
    maxNewPages: 1,
    mipFilter: 'footprint',
    projection: (c) => ({
      uv: c.renderSize[0] === 64 ? [0, 0, 0.5, 0.5] : [0.5, 0.5, 1, 1],
      pixels: [12, 12],
    }),
  })
  assert.throws(() => createMaterialPageHost('bad', { ...config, maxNewPages: 0 }))
  let revision = 1
  const document = render.define(
    'test',
    sceneData({ textureSize: 64 }),
    frame(),
    environmentSlots(),
    surfaces(),
    geometry(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    atlas.feature,
    defineMaterial('red', atlas.surface),
    defineMaterial('blue', atlas.surface),
  )
  const kit = setup({
    modules: [
      sceneHost(),
      atlas.host,
      { id: 'knobs', inputs: { 'bake.level': () => 0.1 * revision, 'bake.tick': () => revision } },
    ],
  })
  try {
    const shared = world()
    const a = await kit.view({ id: 'one', world: shared, document })
    const b = await kit.view({ id: 'two', world: shared, document, size: [32, 32] })
    const progress = []
    for (let tick = 0; tick < 6; tick++) {
      if (tick === 4) revision++
      for (const v of [a, b]) {
        run(v, 1, tick)
        const m = v.inspect().metrics
        progress.push(
          ['generated', 'resident', 'deferred'].map((k) => m['render.material.pages.' + k] ?? 0),
        )
      }
    }
    assert.deepEqual(progress.slice(0, 8), [
      [1, 1, 1],
      [0, 1, 2],
      [1, 2, 0],
      [0, 2, 1],
      [0, 2, 0],
      [1, 3, 0],
      [0, 3, 0],
      [0, 3, 0],
    ])
    assert.deepEqual(progress.slice(8), progress.slice(0, 4))
  } finally {
    kit.renderer.dispose()
    kit.device.dispose()
  }
})
