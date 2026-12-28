import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { defineCall, library } from '../src/engine'
import {
  compileSource,
  feature,
  module as shaderModule,
  render,
  pass,
  read,
  type Document,
} from '../src/index'
import { sceneData, boxMesh, createRenderer, lookAt, sceneHost } from '../src/host'
import { terrainHost, terrainMaterial, terrain, createRaster, fieldHost } from '../src/features'
import {
  checkFrame,
  opaqueHit,
  frame,
  bilinearResolve,
  geometry,
  environmentSlots,
  standardMaterial,
  surfaces,
  lightingSlots,
  surfaceShading,
  deferredLighting,
  simpleToneMap,
  present,
  gbufferWrites,
} from '../src/features'
import { createRecordingDevice } from '../src/backend'
import { fault } from './graph-fixtures'

const program = {
  uses: ['frame.position', 'gbuffer.codec', 'frame.motion'],
  code: `
  struct Hit {
    @builtin(frag_depth) depth:f32,
    @location(0) albedo:vec4f,
    @location(1) normal:vec4f,
    @location(2) material:vec4f,
    @location(3) motion:vec4f,
  }
  @fragment fn fragment(in:Screen) -> Hit {
    let p = frame_ray(in.uv) * 5.0;
    let z = dot(p,view.forward);
    if (z < view.near) { discard; }
    let movement = frame_motion((view.stableViewProjection * vec4f(p,1.0)).xyw,
                            (view.previousViewProjection * vec4f(p,1.0)).xyw);
    return Hit(view.near/z,vec4f(0.3,0.4,0.5,1.0),
      gbuffer_pack_normal(vec3f(0.0,1.0,0.0),0.6,0.0),
      gbuffer_pack_material(MODEL_STANDARD,0.0,0.0,movement.z),vec4f(movement.xy,0.0,0.0));
  }`,
}
const analytic = { id: 'shape', passId: 'shape.hit', description: 'Test shell', program }
const base = render.define(
  'base',
  sceneData({ textureSize: 4 }),
  frame(),
  environmentSlots(),
  surfaces(),
  standardMaterial('standard'),
  lightingSlots(),
  surfaceShading(),
  deferredLighting(),
  bilinearResolve(),
  simpleToneMap(),
  present(),
)
const complete = render.define('scene', base, opaqueHit(analytic))
function sourceOf(document: Document) {
  const registry = library({ 'test@1': defineCall(z.strictObject({}), () => document) })
  return {
    registry,
    source: {
      kind: 'rendering.source',
      contract: 'frame',
      id: 'scene',
      version: 1,
      program: { version: 1, compose: [registry.use('test@1', {})] },
    },
  }
}
for (const compute of [true, false])
  test('Checked opaque composition and source round trip, compute ' + compute, () => {
    const device = createRecordingDevice({ compute })
    try {
      const caps = device.capabilities
      const direct = checkFrame(complete, caps)
      assert.ok(direct.ok, JSON.stringify(!direct.ok && direct.error))
      const { registry, source } = sourceOf(complete)
      const loaded = compileSource(JSON.stringify(source), registry, caps)
      assert.ok(loaded.ok)
      assert.equal(direct.value.hash, loaded.value.plan.hash)
      const expanded = render.define(
        'scene',
        base,
        feature(
          'shape',
          { category: 'geometry', description: analytic.description },
          pass.raster('shape.hit', {
            program,
            depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
            writes: gbufferWrites(),
          }),
        ),
      )
      assert.deepEqual(expanded, complete)
      for (const prepass of [false, true])
        for (const occlusion of [false, true]) {
          const mesh = checkFrame(render.define('mix', complete, geometry({ prepass, occlusion })), caps)
          assert.ok(mesh.ok, JSON.stringify(!mesh.ok && mesh.error))
        }
      const wrong = JSON.parse(JSON.stringify(complete))
      const resources = wrong.features.find((f: { id: string }) => f.id === 'frame').implementations[0]
        .resources
      const texture = resources.find((r: { id: string }) => r.id === 'scene.resolved')
      texture.size = { ...texture.size, to: 'render' }
      const invalid = checkFrame(wrong, caps)
      assert.ok(!invalid.ok)
      assert.equal(invalid.error.code, 'render.frameTexture')
      const bad = sourceOf(wrong)
      const checked = compileSource(bad.source, bad.registry, caps)
      assert.ok(!checked.ok)
      assert.deepEqual(checked.error.path, ['program', 'compose', 0, 'options'])
      const malformed = JSON.parse(JSON.stringify(complete))
      malformed.features
        .find((f: { id: string }) => f.id === 'shape')
        .implementations[0].passes[0].writes.reverse()
      const mismatched = checkFrame(malformed, caps)
      assert.ok(!mismatched.ok)
      assert.equal(mismatched.error.code, 'render.frameSurface')
    } finally {
      device.dispose()
    }
  })
test('Opaque hit rejects reading any reserved attachment', () => {
  for (const id of ['scene.depth', ...gbufferWrites().map((w) => w.resource)]) {
    fault(() => opaqueHit({ ...analytic, reads: [read(id)] }), 'surfaceFeedback')
  }
})

for (const compute of [true, false])
  test('Only a real depth output or vertex can own an opaque pixel, compute ' + compute, () => {
    const device = createRecordingDevice({ compute })
    try {
      const caps = device.capabilities
      const colors =
        '@fragment fn fragment() -> Out {return Out(vec4f(1.0),vec4f(1.0),vec4f(1.0),vec4f(0.0));}'
      const noDepth = render.define(
        'missing',
        base,
        opaqueHit({
          ...analytic,
          program: {
            code: 'struct Unused { @builtin(frag_depth) value: f32 }\n' + colors,
          },
        }),
      )
      const missing = checkFrame(noDepth, caps)
      assert.ok(!missing.ok && missing.error.code === 'render.frameSurface')
      const { source, registry } = sourceOf(noDepth)
      const compiled = compileSource(source, registry, caps)
      assert.ok(!compiled.ok && compiled.error.code === 'render.frameSurface')
      assert.deepEqual(compiled.error.path, ['program', 'compose', 0, 'options'])

      // The hit struct may be declared by any module visible to this pass.
      const start = program.code.indexOf('@fragment')
      const imported = render.define(
        'imported',
        base,
        feature(
          'shape.library',
          { category: 'geometry', description: 'Shared output type' },
          shaderModule('shape.outputs', {
            description: 'Depth and four attachments',
            code: program.code.slice(0, start),
          }),
        ),
        opaqueHit({
          ...analytic,
          program: { uses: [...program.uses, 'shape.outputs'], code: program.code.slice(start) },
        }),
      )
      const linked = checkFrame(imported, caps)
      assert.ok(linked.ok, JSON.stringify(!linked.ok && linked.error))

      const mesh = render.define(
        'positions',
        base,
        feature(
          'positions.draw',
          { category: 'geometry', description: 'Vertex depth' },
          pass.raster('positions.hit', {
            writes: gbufferWrites(),
            depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
            program: {
              code:
                `@vertex fn vertex(@builtin(vertex_index) i:u32) -> @builtin(position) vec4f {
          let p=vec2f(f32(i & 2u),f32((i << 1u) & 2u));
          return vec4f(p*2.0-1.0,0.5,1.0);
        }` + colors,
            },
          }),
        ),
      )
      const vertex = checkFrame(mesh, caps)
      assert.ok(vertex.ok, JSON.stringify(!vertex.ok && vertex.error))

      const orphan = render.define(
        'orphan',
        base,
        feature(
          'shape',
          { category: 'geometry', description: 'Extra depth' },
          pass.raster('shape.hit', {
            program,
            depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
            writes: gbufferWrites(),
          }),
          pass.raster('shape.extra', {
            depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
            program: {
              code: '@fragment fn fragment(in:Screen) -> @builtin(frag_depth) f32 {return 1.0;}',
            },
          }),
        ),
      )
      const unpaired = checkFrame(orphan, caps)
      assert.ok(!unpaired.ok && unpaired.error.code === 'render.frameSurface')
      assert.deepEqual(unpaired.error.path, ['passes', 'shape.extra'])
    } finally {
      device.dispose()
    }
  })

test('native depth is initialized once across occluders, terrain and analytic hits', async () => {
  const bed = createRaster({ columns: 9, rows: 9, spacing: 1, origin: [-4, -4] })
  for (const size of [
    [1920, 1080],
    [3840, 2160],
  ] as const)
    for (const compute of [true, false])
      for (const occlusion of [true, false])
        for (const prepass of [true, false])
          for (const ground of [true, false])
            for (const hit of [true, false]) {
              const device = createRecordingDevice({ compute })
              const renderer = createRenderer({
                device,
                modules: [
                  sceneHost(),
                  fieldHost({ rasters: { 'terrain.heights': bed } }),
                  terrainHost({ material: 'soil' }),
                ],
              })
              try {
                const document = render.define(
                  'test',
                  base,
                  geometry({ occlusion, prepass }),
                  ...(ground
                    ? [
                        terrain({ filter: 'linear', size: [9, 9], quads: 8, refinement: 3 }),
                        terrainMaterial(standardMaterial('soil')),
                      ]
                    : []),
                  ...(hit ? [opaqueHit(analytic)] : []),
                )
                const view = await renderer.view({
                  id: 'v',
                  document,
                  size,
                  camera: {
                    position: [0, 2, 4],
                    rotation: lookAt([0, 2, 4], [0, 0, 0]),
                    near: 0.04,
                    fov: 1,
                  },
                  world: {
                    id: 'w',
                    revision: 1,
                    environment: {},
                    textures: [],
                    lights: [],
                    meshes: [boxMesh('cube')],
                    surfaces: [{ id: 'rock', program: 'standard' }],
                    instances: [{ id: 'i', mesh: 'cube', surface: 'rock', position: [0, 0, 0] }],
                  },
                })
                view.render({ time: 0, delta: 0, cut: true })
                const loads = device.commands.flatMap((c) =>
                  c.kind === 'raster' && c.depth?.write ? [c.depth.load] : [],
                )
                assert.deepEqual(view.inspect().renderSize, size)
                assert.equal(loads[0], 'clear')
                assert.ok(loads.slice(1).every((value) => value === 'load'))
                view.dispose()
              } finally {
                renderer.dispose()
              }
            }
})
