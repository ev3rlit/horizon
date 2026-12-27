import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { defineFeature, library } from '../../engine/src/composition/index'
import { compileSource, render, sourceFeature } from '../src/index'
import { createRecordingDevice } from '../src/backend'
import { boxMesh, createRenderer, inspectRender, lookAt, sceneData, sceneHost } from '../src/host'
import * as f from '../src/features'
import { layer, mask, surface } from '../src/features/material'

// Authored v1 values, deliberately not built with library.use or derived from feature defaults.
const source = {
  kind: 'rendering.source',
  version: 1,
  contract: 'frame',
  id: 'coast',
  program: {
    version: 1,
    compose: [
      { use: 'frame@1', options: {} },
      { use: 'mesh@1', options: { occlusion: false } },
      { use: 'shell@1', options: {} },
      { use: 'ground@1', options: { filter: 'linear' } },
      {
        use: 'wet@1',
        options: {
          operatorVersion: 1,
          id: 'environment.wetness',
          field: 0.375,
          contract: { range: [0, 1] },
        },
      },
    ],
  },
}

const wet = surface.wet(
  surface.layers(
    surface.of({ roughness: 0.25 }),
    layer(surface.of({ roughness: 0.75 }), mask.slope(10, 40)),
  ),
  mask.slot('environment.wetness'),
)
const empty = z.strictObject({})
function registry(motion = true) {
  return library({
    'frame@1': defineFeature(empty, () =>
      render.define(
        'base',
        sceneData({ textureSize: 4 }),
        f.frame(),
        f.environmentSlots(),
        f.surfaces(),
        f.defineMaterial('pebble', wet),
        f.lightingSlots(),
        f.surfaceShading(),
        f.deferredLighting(),
        f.bilinearResolve(),
        f.simpleToneMap(),
        f.present(),
      ),
    ),
    'mesh@1': sourceFeature(f.geometry),
    'shell@1': defineFeature(empty, () =>
      f.opaqueHit({
        id: 'shell',
        passId: 'shell.hit',
        description: 'Inside a sphere of radius 5 m',
        program: {
          uses: ['frame.position', 'gbuffer.codec'],
          code: `
        struct Hit {
          @builtin(frag_depth) depth:f32,
          @location(0) albedo:vec4f, @location(1) normal:vec4f, @location(2) material:vec4f,
          ${motion ? '@location(3) motion:vec4f,' : ''}
        }
        @fragment fn fragment(in:Screen) -> Hit {
          let ray = frame_ray(in.uv);
          let forward = 5.0 * dot(ray,view.forward);
          if (forward < view.near) {discard;}
          return Hit(view.near / forward, vec4f(0.5,0.5,0.5,1.0),
            gbuffer_pack_normal(-ray,0.5,0.0), gbuffer_pack_material(MODEL_STANDARD,0.0,0.0,1.0)
            ${motion ? ', vec4f(0.0)' : ''});
        }`,
        },
      }),
    ),
    'ground@1': defineFeature(z.strictObject({ filter: z.literal('linear') }), ({ filter }) =>
      render.define(
        'land',
        f.groundDocument(
          { filter, size: [9, 9], quads: 8, refinement: 3 },
          {
            space: 'coast',
            revision: 0,
            centerXZ: [0, 0],
            cells: 8,
            stepM: 0.125,
            edgeCells: 1,
            protectedRadiusM: 0.25,
          },
        ),
        f.terrainMaterial(f.defineMaterial('soil', wet)),
      ),
    ),
    'wet@1': f.sourceField,
  })
}

const channels = ['gbuffer.albedo', 'gbuffer.normal', 'gbuffer.material', 'gbuffer.motion']
const writes = ['geometry.draw', 'shell.hit', 'terrain.draw']

for (const compute of [true, false]) {
  const language = compute ? 'wgsl' : 'glsl'
  test(`reopen v1, reorder opaque calls and check actual shared attachments and clears in ${language}`, async () => {
    const device = createRecordingDevice({ compute })
    const grid = { columns: 9, rows: 9, spacing: 1, origin: [-4, -4] } as const
    const bed = f.createRaster(
      grid,
      Float32Array.from({ length: 81 }, (_, i) => ((i % 9) - 4) / 4 + (Math.floor(i / 9) - 4) / 2),
    )
    const detail = f.createRaster({ ...grid, spacing: 0.125, origin: [-0.5, -0.5] })
    const renderer = createRenderer({
      device,
      modules: [
        sceneHost(),
        f.fieldHost({
          rasters: { 'terrain.heights': bed, 'ground.offset': detail },
        }),
        f.terrainHost({ material: 'soil' }),
      ],
    })
    try {
      assert.equal(device.language, language)
      const original = JSON.stringify(source)
      const reversed = structuredClone(source)
      reversed.program.compose.splice(1, 3, ...source.program.compose.slice(1, 4).reverse())
      for (const wire of [original, JSON.stringify(reversed)]) {
        const compiled = compileSource(wire, registry(), device.capabilities)
        if (!compiled.ok) assert.fail(JSON.stringify(compiled.error))
        const { document, plan, origins } = compiled.value
        // A pre-frame v1 program has no contract or bindings. Reopen it with a fresh registry.
        const legacy = compileSource(
          JSON.stringify({ ...JSON.parse(wire), contract: undefined }),
          registry(),
          device.capabilities,
        )
        if (!legacy.ok) assert.fail(JSON.stringify(legacy.error))
        assert.equal(legacy.value.plan.hash, plan.hash)
        assert.deepEqual(legacy.value.origins, origins)
        const direct = f.checkFrame(document, device.capabilities)
        assert.ok(direct.ok && direct.value.hash === plan.hash)
        assert.deepEqual(
          origins.find((o) => o.id === 'terrain'),
          {
            id: 'terrain',
            use: 'ground@1',
            path: ['program', 'compose', wire === original ? 3 : 1, 'options'],
          },
        )
        for (const row of plan.passes.filter((row) => writes.includes(row.pass.id)))
          assert.deepEqual(
            row.writes.map(({ to }) => to.resource),
            channels,
          )
        const view = await renderer.view({
          id: 'frame',
          document,
          size: [193, 117],
          scale: [2, 3],
          camera: { position: [0, 2, 4], rotation: lookAt([0, 2, 4], [0, 0, 0]), near: 0.04, fov: 1 },
          world: {
            id: 'coast',
            revision: 1,
            environment: {},
            textures: [],
            meshes: [boxMesh('cube')],
            surfaces: [{ id: 'rock', program: 'pebble' }],
            instances: [{ id: 'sample', mesh: 'cube', surface: 'rock', position: [0, 0, 0] }],
            lights: [
              {
                id: 'sun',
                kind: 'directional',
                color: [1, 1, 1],
                illuminance: 90000,
                direction: [0, -1, 0],
              },
            ],
          },
        })
        try {
          device.clear()
          view.render({ time: 0, delta: 0, cut: true })
          const commands = device.commands
          const draws = commands
            .filter((c) => c.kind === 'raster')
            .filter((c) => writes.includes(c.label))
          assert.deepEqual(draws.map((d) => d.label).sort(), writes)
          const first = draws[0]
          const targets = first.colors.map((c) => c.texture)
          assert.equal(new Set([...targets, first.depth?.texture]).size, 5)
          for (const [i, draw] of draws.entries()) {
            assert.ok(draw.batches.length > 0 && draw.depth?.write)
            assert.equal(draw.depth.texture, first.depth?.texture)
            assert.equal(draw.depth.load, i ? 'load' : 'clear')
            assert.equal(draw.depth.clear, 0)
            assert.deepEqual(
              draw.colors.map((c) => c.texture),
              targets,
            )
            assert.ok(draw.colors.every((c) => c.load === (i ? 'load' : 'clear')))
          }
          const info = inspectRender(view)
          for (const [id, format, width, height, bytes] of [
            ['scene.depth', 'depth32float', 129, 78, 4],
            ['gbuffer.albedo', 'rgba8unorm-srgb', 129, 78, 4],
            ['gbuffer.normal', 'rgba16float', 129, 78, 8],
            ['gbuffer.material', 'rgba8unorm', 129, 78, 4],
            ['gbuffer.motion', 'rg16float', 129, 78, 4],
            ['scene.color', 'rgba16float', 129, 78, 8],
            ['scene.resolved', 'rgba16float', 193, 117, 8],
            ['display.color', 'rgba8unorm', 193, 117, 4],
          ] as const) {
            const item = info.resources.find((r) => r.id === id)
            assert.ok(item)
            assert.deepEqual(
              [item.format, item.width, item.height, item.estimatedBytes],
              [format, width, height, width * height * bytes],
              id,
            )
          }
          assert.equal(
            commands.filter((c) => 'label' in c && c.label === 'toneMapping.simple').length,
            1,
          )
          assert.equal(commands.filter((c) => c.kind === 'present').length, 1)
        } finally {
          view.dispose()
        }
      }
      assert.equal(JSON.stringify(source), original)
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })

  test(`fail v1 before execution if a writer omits motion or the ${language} device cannot draw HDR`, () => {
    const device = createRecordingDevice({ compute })
    try {
      const caps = device.capabilities
      const wire = JSON.stringify(source)
      const incomplete = compileSource(wire, registry(false), caps)
      assert.ok(!incomplete.ok && incomplete.error.code === 'render.targetMismatch')
      assert.deepEqual(incomplete.error.path, ['program', 'compose', 2, 'options'])
      // Attachment budget for albedo, normal, material and motion is 8 + 8 + 8 + 4.
      // Packed allocation bytes are a distinct quantity, checked in the view above.
      const limits = { ...caps.limits, colorBytes: 28, colorAttachments: 4 }
      const calls = registry()
      assert.ok(compileSource(wire, calls, { ...caps, limits }).ok)
      const narrow = compileSource(wire, calls, { ...caps, limits: { ...limits, colorBytes: 27 } })
      assert.ok(!narrow.ok && narrow.error.code === 'render.attachments')
      for (const format of ['depth32float', 'rgba16float', 'rg16float', 'rgba8unorm-srgb'] as const) {
        const formats = { ...caps.formats, [format]: { ...caps.formats[format]!, render: false } }
        const result = compileSource(wire, calls, { ...caps, formats })
        assert.ok(!result.ok, format)
        assert.match(result.error.message ?? '', new RegExp(format))
      }
      assert.deepEqual(device.commands, [])
    } finally {
      device.dispose()
    }
  })
}
