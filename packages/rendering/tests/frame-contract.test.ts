import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { defineCall, library } from '../src/engine'
import { compileSource, feature, render, pass, read, type Document } from '../src/index'
import { sceneData } from '../src/host'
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
    let move = frame_motion((view.stableViewProjection * vec4f(p,1.0)).xyw,
                            (view.previousViewProjection * vec4f(p,1.0)).xyw);
    return Hit(view.near/z,vec4f(0.3,0.4,0.5,1.0),
      gbuffer_pack_normal(vec3f(0.0,1.0,0.0),0.6,0.0),
      gbuffer_pack_material(MODEL_STANDARD,0.0,0.0,move.z),vec4f(move.xy,0.0,0.0));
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
