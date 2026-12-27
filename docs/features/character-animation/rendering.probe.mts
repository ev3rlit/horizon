// Run at repository root with node --import tsx docs/features/character-animation/rendering.probe.mts
import assert from 'node:assert/strict'
import { render, compilePlanResult } from '../../../packages/rendering/src/index.ts'
import { createRecordingDevice } from '../../../packages/rendering/src/backend.ts'
import * as f from '../../../packages/rendering/src/features/index.ts'
import {
  boxMesh,
  createRenderer,
  inspectRender,
  lookAt,
  sceneBuffers,
  sceneData,
  sceneHost,
  type HostModule,
  type RenderView,
  type RenderWorld,
} from '../../../packages/rendering/src/host/index.ts'
// Internal reader for the byte offsets in the declared layout, as in scene-pack.test.ts.
import { elementLayout } from '../../../packages/rendering/src/shader/layout.ts'

const document = render.define(
  'poseProbe',
  sceneData({ textureSize: 4 }),
  f.frame(),
  f.environmentSlots(),
  f.surfaces(),
  f.standardMaterial(),
  f.geometry({ prepass: true, occlusion: false }),
  f.lightingSlots(),
  f.surfaceShading(),
  f.deferredLighting(),
  f.cascadedShadows({ count: 2, resolution: 512 }),
  f.shadowMask(),
  f.bilinearResolve(),
  f.simpleToneMap(),
  f.present(),
)
const mesh = boxMesh('body')
function world(revision: number, x: number, body = mesh): RenderWorld {
  return {
    id: 'same',
    revision,
    meshes: [body],
    textures: [],
    environment: {},
    surfaces: [{ id: 'skin', program: 'standard' }],
    instances: [{ id: 'actor', mesh: body.id, surface: 'skin', position: [x, 0, 0] }],
    lights: [
      { kind: 'directional', id: 'sun', direction: [0, -1, 0], color: [1, 1, 1], illuminance: 1e4 },
    ],
  }
}

async function read(view: RenderView) {
  const { data } = await view.capture('scene.instances')
  const bytes = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const { fields } = elementLayout(sceneBuffers.instances.fields)
  const field = (name: string) => bytes.getFloat32(fields.find((f) => f.name === name)!.offset, true)
  return [field('position'), field('previousPosition'), field('radius')]
}

for (const compute of [true, false]) {
  const device = createRecordingDevice({ compute })
  const caps = device.capabilities
  const limit = compute ? 'storageBuffers' : 'sampledTextures'
  const constrained = compilePlanResult(document, { ...caps, limits: { ...caps.limits, [limit]: 1 } })
  assert.equal(constrained.ok, false)
  assert.equal(constrained.error.code, 'render.limit')
  const { pass, used, allowed } = constrained.error.context
  assert.equal(constrained.error.context.limit, limit)
  assert.deepEqual([pass, used, allowed], compute ? ['geometry.lod', 3, 1] : ['geometry.marks', 2, 1])
  const scene = sceneHost()
  const adopted: [number, boolean][] = []
  const observer: HostModule = {
    ...scene,
    operations: {
      ...scene.operations,
      'scene.upload': (context) => {
        scene.operations!['scene.upload'](context)
        const pair: [number, boolean] = [context.world.revision, context.historyValid]
        context.afterSubmit(() => adopted.push(pair))
      },
    },
  }
  const renderer = createRenderer({ device, modules: [observer, f.shadowHost()] })
  const options = {
    document,
    world: world(10, 0),
    size: [160, 90] as const,
    camera: { position: [0, 1, 5] as const, rotation: lookAt([0, 1, 5], [0, 0, 0]), fov: 1, near: 0.04 },
  }
  const a = await renderer.view({ ...options, id: 'A' })
  const b = await renderer.view({ ...options, id: 'B' })
  const c = await renderer.view({ ...options, id: 'C' })
  const frame = (n: number) => ({ time: n / 60, delta: 1 / 60 })
  for (const v of [a, b, c]) v.render(frame(10))
  const initial = await read(a)
  const implementation = inspectRender(a).capabilities.selected.find(
    (x) => x.feature === 'geometry',
  )?.implementation
  assert.equal(implementation, compute ? 'compute' : 'host')
  assert.deepEqual(adopted, [
    [10, false],
    [10, false],
    [10, false],
  ])
  assert.deepEqual(initial.slice(0, 2), [0, 0])
  // These are real encoder bindings, not evidence of shader execution.
  const passes = ['geometry.depth.solid', 'geometry.draw', 'shadow.cascade0.still.solid']
  const bindings = passes.map((id) => {
    const raster = device.commands.find((c) => c.kind === 'raster' && c.label === id)
    assert.ok(raster?.kind === 'raster')
    const batch = raster.batches[0]
    assert.match(batch.vertices[0], /^scene\.vertices#/)
    assert.match(batch.indices!, /^scene\.indices#/)
    return [batch.vertices[0], batch.indices]
  })
  assert.deepEqual(bindings, [bindings[0], bindings[0], bindings[0]])
  function uploads() {
    const bytes: Record<string, number> = {}
    for (const c of device.commands) {
      if (c.kind !== 'writeBuffer' || !c.buffer.startsWith('scene.')) continue
      const name = c.buffer.split('#')[0]
      bytes[name] = (bytes[name] ?? 0) + c.bytes
    }
    return bytes
  }

  device.clear()
  await a.update({ world: world(11, 0.25) })
  a.render(frame(11))
  assert.deepEqual(await read(a), [0.25, 0, initial[2]])
  const move = uploads()
  assert.deepEqual(move, { 'scene.instances': 192 })
  // Standalone view B fails before the device accepts. C skips this revision.
  const begin = device.begin.bind(device)
  device.begin = (n) => ({
    ...begin(n),
    submit() {
      throw new Error('rejected B11')
    },
  })
  assert.throws(() => b.render(frame(11)), /rejected B11/)
  device.begin = begin
  assert.equal(b.inspect().execution.submitted, 1)
  assert.equal(c.inspect().execution.submitted, 1)
  assert.deepEqual(adopted.slice(3), [[11, true]])

  await a.update({ world: world(12, 0.5) })
  const at12 = []
  for (const v of [a, b, c]) {
    v.render(frame(12))
    const [current, previous] = await read(v)
    at12.push([v.id, current, previous, adopted.at(-1)?.[1]])
  }
  // Characterization of the present shared instance table. Proposal v2 would
  // retain x=0 from revision 10 independently in the last two views.
  assert.deepEqual(at12, [
    ['A', 0.5, 0.25, true],
    ['B', 0.5, 0.25, false],
    ['C', 0.5, 0.25, true],
  ])
  assert.deepEqual(adopted.slice(4), [
    [12, true],
    [12, false],
    [12, true],
  ])

  device.clear()
  // Same topology and instance position, new mesh object and dimensions.
  await a.update({ world: world(13, 0.5, boxMesh('body', 2)) })
  a.render(frame(13))
  const replaced = await read(a)
  assert.deepEqual(replaced.slice(0, 2), [0.5, 0.5])
  assert.ok(Math.abs(replaced[2] - Math.sqrt(3)) < 0.001)
  const resize = uploads()
  assert.deepEqual(resize, {
    'scene.vertices': 768,
    'scene.indices': 144,
    'scene.meshes': 48,
    'scene.instances': 192,
  })
  a.render({ ...frame(14), cut: true })
  assert.deepEqual(adopted.slice(7), [
    [13, true],
    [13, false],
  ])
  renderer.dispose()
  assert.deepEqual(device.live, [])
  console.log(
    JSON.stringify({
      implementation,
      rejection: { limit, pass, used, allowed },
      at12,
      move,
      resize,
      radius: [initial[2], replaced[2]],
    }),
  )
}
