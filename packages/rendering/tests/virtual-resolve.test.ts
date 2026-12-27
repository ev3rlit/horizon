import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../src/backend'
import * as f from '../src/features'
import { sceneData } from '../src/host'
import { input, render } from '../src/index'
import { linkProgram } from '../src/shader/link'

const id = 'geometry.virtual.resolve'
const visibility = 'geometry.virtual.visibility'

function scene(virtualRaster: boolean, occlusion: boolean, prepass: boolean) {
  return render.define(
    'virtual',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.standardMaterial(),
    f.geometry({ virtual: true, virtualRaster, occlusion, prepass }),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    prepass ? f.temporalResolve() : f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
}

for (const occlusion of [true, false]) {
  for (const prepass of [true, false]) {
    test(`virtual hits join hardware depth and shading, occlusion ${occlusion}, prepass ${prepass}`, () => {
      const device = createRecordingDevice({ compute: true })
      try {
        const frame = f.checkFrame(scene(true, occlusion, prepass), device.capabilities)
        assert.ok(frame.ok, JSON.stringify(!frame.ok && frame.error))
        const plan = frame.value
        const resolved = plan.passes.filter((row) => row.pass.id === id)
        assert.equal(resolved.length, 1)
        const hit = resolved[0]
        const owner = plan.passes.find((row) => row.pass.id === 'geometry.virtual.owner')
        assert.ok(owner && hit.after.includes(owner.pass.id))
        const producer = owner.writes.find((output) => output.write.resource === visibility)
        assert.ok(producer)
        assert.deepEqual(hit.reads.find((item) => item.read.resource === visibility)?.from, producer.to)
        assert.equal(hit.depth?.to?.resource, 'scene.depth')
        // Every writer in a stage shares its load mode. Early occluders must survive.
        const clears = plan.passes.filter(
          (row) => row.depth?.to?.resource === 'scene.depth' && row.depth.load === 'clear',
        )
        assert.equal(clears.length, 1)
        if (occlusion) assert.match(clears[0].pass.id, /Early(\.|$)/)
        assert.deepEqual(
          hit.writes.map((out) => out.write),
          f.gbufferWrites(),
        )
        assert.equal(hit.programs.length, 1)
        const shader = linkProgram(hit, 0, plan, 'wgsl')
        assert.deepEqual(shader.stages, ['vertex', 'fragment'])
        const uniforms = shader.bindings.find((binding) => binding.kind === 'uniforms')
        assert.deepEqual(uniforms?.values.width.value, input('virtual.width'))
        assert.equal(uniforms?.values.temporal_bias?.value, prepass ? -0.5 : undefined)
        const reads = shader.bindings.flatMap((binding) =>
          binding.kind === 'buffer' || binding.kind === 'texture'
            ? [hit.reads[binding.read].read.resource]
            : [],
        )
        assert.deepEqual(reads.sort(), [
          visibility,
          'scene.colorTextures',
          'scene.dataTextures',
          'scene.indices',
          'scene.instances',
          'scene.meshes',
          'scene.surfaces',
          'scene.vertices',
        ])
        for (const module of ['surface.standard', 'surface.normals', 'surface.gbuffer', 'frame.motion'])
          assert.ok(shader.modules.includes(module), module)
        const source = shader.wgsl!.source.code
        assert.match(source, /@builtin\(frag_depth\)/)
        assert.match(source, /bitcast<f32>\(hit.depthBits\)/)
        assert.match(source, /textureSampleGrad\(/)
        assert.doesNotMatch(source, /textureSample\(|dpd[xy]\(uv\)|atomic</)
      } finally {
        device.dispose()
      }
    })
  }
}

test('hardware-only and non-compute paths allocate no virtual visibility or resolve pass', () => {
  for (const compute of [true, false]) {
    const device = createRecordingDevice({ compute })
    try {
      const frame = f.checkFrame(scene(!compute, true, false), device.capabilities)
      assert.ok(frame.ok, JSON.stringify(!frame.ok && frame.error))
      assert.ok(!frame.value.passes.some((row) => row.pass.id === id))
      assert.ok(!frame.value.resources.some((row) => row.resource.id === visibility))
      assert.ok(frame.value.passes.some((row) => row.pass.id.startsWith('geometry.draw')))
    } finally {
      device.dispose()
    }
  }
})
