import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../src/backend'
import * as f from '../src/features'
import {
  boxMesh,
  createRenderer,
  createVirtualGeometry,
  openGeometrySource,
  sceneData,
  sceneHost,
  type GeometryView,
} from '../src/host'
import { buildVirtualMesh } from '../src/virtual/builder'
import { render } from '../src/index'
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
        const count = plan.passes.find((row) => row.pass.id === 'geometry.count')!
        assert.ok(count.reads.some((row) => row.read.resource === 'geometry.virtual.route'))
        assert.match(linkProgram(count, 0, plan, 'wgsl').wgsl!.source.code, /count_level\(i, 0u\)/)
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
        assert.equal(uniforms?.values.width, undefined)
        assert.deepEqual(hit.pass.type === 'raster' && hit.pass.draw, {
          kind: 'indirectVertices',
          args: 'geometry.virtual.tileDraw',
          count: 1,
        })
        assert.match(shader.wgsl!.source.code, /virtual_pixels\[in\.offset \+/)
        assert.equal(uniforms?.values.temporal_bias?.value, prepass ? -0.5 : undefined)
        const reads = shader.bindings.flatMap((binding) =>
          binding.kind === 'buffer' || binding.kind === 'texture'
            ? [hit.reads[binding.read].read.resource]
            : [],
        )
        assert.deepEqual(reads.sort(), [
          'geometry.virtual.tiles',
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

test('hybrid debug views keep visible virtual marks and can prune the material resolve', async () => {
  const { mesh, payloads } = await buildVirtualMesh(boxMesh('rock'))
  const source = await openGeometrySource([mesh], async (page) => payloads.get(page.id)!)
  const stream = createVirtualGeometry(source, { bytes: 1 << 20 })
  const renderer = createRenderer({ device: createRecordingDevice(), modules: [sceneHost()] })
  try {
    const eye: GeometryView = {
      camera: { position: [0, 0, 6], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 },
      size: [80, 48],
    }
    const { world } = stream.resolve(
      {
        id: 'field',
        revision: 1,
        textures: [],
        meshes: [],
        lights: [],
        environment: {},
        surfaces: [{ id: 'basalt', program: 'standard' }],
        instances: [{ id: 'stone', mesh: 'rock', position: [0, 0, 0], surface: 'basalt' }],
      },
      [eye],
      { path: 'hybrid' },
    )
    const view = await renderer.view({ ...eye, id: 'debug', document: scene(true, true, false), world })
    const marks = 'geometry.virtual.mark'
    assert.ok(!view.plan.passes.some((row) => row.pass.id === marks))
    await view.show('occluders')
    assert.ok(view.plan.culled.some((row) => row.pass === id && row.reason === 'unused'))
    view.render({ time: 0, delta: 0 })
    for (const name of ['instances', 'lod', 'culling']) {
      await view.show(name)
      const pass = view.plan.passes.find((row) => row.pass.id === marks)
      assert.ok(pass && pass.pass.type === 'raster')
      assert.equal(pass.pass.depth?.compare, 'equal')
      assert.equal(pass.pass.depth?.write, false)
      assert.ok(pass.reads.some((item) => item.read.resource === visibility))
      assert.equal(pass.writes[0].write.resource, 'geometry.marks')
      const shader = linkProgram(pass, 0, view.plan, 'wgsl').wgsl!.source.code
      assert.match(shader, /@builtin\(frag_depth\)/)
      assert.match(shader, /bitcast<f32>\(hit.depthBits\)/)
      view.render({ time: 0, delta: 0 })
      assert.ok(view.inspect().passes.some((row) => row.pass === marks && row.state === 'ran'))
    }
    await view.show(null)
    assert.ok(!view.plan.passes.some((row) => row.pass.id === marks))
    await assert.rejects(view.update({ document: scene(false, true, false) }), /matching compute/)
  } finally {
    renderer.dispose()
    stream.dispose()
  }
})
