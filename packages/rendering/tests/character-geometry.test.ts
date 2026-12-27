import { test } from 'node:test'
import assert from 'node:assert/strict'
import { render, type Feature } from '../src/index'
import { createRecordingDevice } from '../src/backend'
import * as f from '../src/features'
import { createRenderer, sceneHost, sceneData, lookAt, type RenderView } from '../src/host'
import {
  characterGeometry,
  deformWorld,
  openCharacterView,
  createWorldBinding,
  type DeformationRow,
} from '../src/integration'
import { fault } from '../src/ir/fault'
import { compose } from '../src/scene/math'

function world(
  revision: number,
  path: 'cpu' | 'vertex' | 'auto',
  change: Partial<DeformationRow> = {},
  maxBytes?: number,
) {
  const x = Math.min(2, revision - 10) * 0.25
  const positions = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ]
  const row: DeformationRow = {
    instance: 'actor',
    generation: 0,
    mappingRevision: revision >= 13 ? 2 : 1,
    bindingRevision: revision >= 13 ? 2 : 1,
    sample: {
      key: 'actor',
      revision: 1,
      topology: 1,
      positions: positions.map(([a, b, c]) => [a + x, b, c]),
      corners: [0, 1, 2],
      normals: [
        [0, 0, 1],
        [0, 0, 1],
        [0, 0, 1],
      ],
    },
    vertex: {
      positions,
      table: { offsets: [0, 1, 2, 3], values: [1, 1, 1], joints: [0, 0, 0] },
      palette: [compose([x, 0, 0])],
    },
    ...change,
  }
  return deformWorld(
    {
      id: 'world',
      revision,
      meshes: [],
      textures: [],
      lights: [
        { kind: 'directional', id: 'sun', direction: [0, -1, 0], color: [1, 1, 1], illuminance: 10000 },
      ],
      environment: {},
      surfaces: [{ id: 'skin', program: 'standard' }],
      instances: [{ id: 'actor', surface: 'skin', mesh: 'body', position: [0, 0, 0] }],
    },
    { scope: 'sim', tick: revision, generation: 0, at: revision, path, instances: [row], maxBytes },
  )
}

function scene(part: Feature) {
  return render.define(
    'active',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.standardMaterial(),
    part,
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.cascadedShadows({ count: 2, resolution: 512 }),
    f.shadowMask(),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
}
async function setup(compute: boolean, path: 'cpu' | 'vertex' | 'auto') {
  const document = scene(characterGeometry({ prepass: true, occlusion: false }))
  const device = createRecordingDevice({ compute })
  const renderer = createRenderer({ device, modules: [sceneHost(), f.shadowHost()] })
  const start = world(10, path)
  const view = (id: string) =>
    renderer.view({
      id,
      document,
      world: start,
      camera: { position: [0, 0, 5], rotation: lookAt([0, 0, 5], [0, 0, 0]), fov: 1, near: 0.04 },
      size: [160, 90],
    })
  return { device, renderer, view }
}
async function previous(view: RenderView) {
  const { data } = await view.capture('scene.deformations')
  const floats = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
  return [floats[0], Math.sign(floats[3])]
}
const frame = (i: number) => ({ time: i / 60, delta: 1 / 60 })
for (const compute of [true, false])
  for (const path of ['cpu', 'vertex'] as const)
    test(
      'deformation history and actual depth, color and shadow bindings ' + path + ' compute=' + compute,
      async () => {
        const { device, renderer, view } = await setup(compute, path)
        const a = await view('A'),
          b = await view('B'),
          c = await view('C')
        const all = [a, b, c]
        for (const v of all) {
          v.render(frame(10))
          assert.deepEqual(await previous(v), [0, -1])
          assert.equal(v.inspect().metrics['render.deformation.' + path], 1)
        }
        for (const label of ['geometry.depth.solid', 'geometry.draw', 'shadow.cascade0.still.solid']) {
          const draw = device.commands.find((c) => c.kind === 'raster' && c.label === label)
          assert.ok(draw?.kind === 'raster')
          assert.ok(
            draw.batches[0].bindings.some(
              (b) => b.kind === 'buffer' && b.buffer.startsWith('scene.deformations#'),
            ),
            label,
          )
        }
        await a.update({ world: world(11, path) })
        a.render(frame(11))
        assert.deepEqual(await previous(a), [0, 1])
        const begin = device.begin.bind(device)
        device.begin = (n) => ({
          ...begin(n),
          submit() {
            throw fault('frameDropped', [], 'Rejected test frame')
          },
        })
        assert.throws(() => b.render(frame(11)), /Rejected test frame/)
        device.begin = begin
        await a.update({ world: world(12, path) })
        for (const v of all) {
          v.render(frame(12))
          assert.deepEqual(await previous(v), [v === a ? 0.25 : 0, 1])
        }
        await a.update({ world: world(13, path) })
        for (const v of all) {
          v.render(frame(13))
          assert.deepEqual(await previous(v), [0.5, -1])
        }
        a.render({ ...frame(14), cut: true })
        assert.deepEqual(await previous(a), [0.5, -1])
        renderer.dispose()
        assert.deepEqual(device.live, [])
      },
    )

test('forced vertex, automatic fallback and byte reservation at the precise limit', async () => {
  const { device, renderer, view } = await setup(false, 'auto')
  const v = await view('limit')
  v.render(frame(10))
  const vertexBytes = v.inspect().metrics['render.deformation.bytes']
  assert.equal(vertexBytes, 256)
  await v.update({ world: world(11, 'vertex', {}, vertexBytes) })
  v.render(frame(11))
  assert.equal(v.inspect().metrics['render.deformation.vertex'], 1)
  const { vertex } = world(12, 'vertex').deformations!.instances[0]
  const tooMany = { ...vertex!, morphs: Array.from({ length: 5 }, () => ({ weight: 0 })) }
  assert.throws(() => world(12, 'vertex', { vertex: tooMany }), /four influences/)
  await v.update({ world: world(12, 'auto', { vertex: tooMany }) })
  v.render(frame(12))
  assert.equal(v.inspect().metrics['render.deformation.cpu'], 1)
  const cpuBytes = v.inspect().metrics['render.deformation.bytes']
  assert.equal(cpuBytes, 64)
  await v.update({ world: world(13, 'auto', {}, cpuBytes) })
  v.render(frame(13))
  assert.equal(v.inspect().metrics['render.deformation.cpuFallback'], 1)
  device.clear()
  await assert.rejects(v.update({ world: world(14, 'vertex', {}, vertexBytes - 1) }))
  await assert.rejects(v.update({ world: world(14, 'auto', {}, cpuBytes - 1) }))
  assert.equal(device.commands.filter((c) => c.kind === 'writeBuffer' || c.kind === 'submit').length, 0)
  assert.equal(v.inspect().execution.submitted, 4)
  renderer.dispose()
})

test('auto prepares complete documents and retries only a resource failure; forced and malformed input never retry', async () => {
  const device = createRecordingDevice({ compute: false })
  const renderer = createRenderer({ device, modules: [sceneHost(), f.shadowHost()] })
  const attempts: string[] = []
  const prepare = (path: 'cpu' | 'vertex' | 'auto', maxBytes: number, bad = false) =>
    openCharacterView(renderer, {
      id: 'selection',
      world: world(10, path, {}, maxBytes),
      camera: { position: [0, 0, 5], rotation: lookAt([0, 0, 5], [0, 0, 0]), fov: 1, near: 0.04 },
      size: [160, 90],
      document: (part) => {
        attempts.push(path)
        return bad ? render.define('bad', part, part) : scene(part)
      },
    })
  const vertex = await prepare('auto', 256)
  assert.ok(vertex.ok, JSON.stringify(vertex.ok ? null : vertex.error))
  assert.equal(vertex.value.path, 'vertex')
  vertex.value.view.render(frame(10))
  const data = (await vertex.value.view.capture('scene.vertexOperands')).data
  assert.equal(new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)[0], 1)
  vertex.value.view.dispose()
  const cpu = await prepare('auto', 64)
  assert.ok(cpu.ok)
  assert.equal(cpu.value.path, 'cpu')
  assert.equal(cpu.value.rejected[0].code, 'animation.capacity')
  cpu.value.view.render(frame(10))
  assert.equal(cpu.value.view.inspect().metrics['render.deformation.cpu'], 1)
  cpu.value.view.dispose()
  const failures = await prepare('auto', 63)
  assert.equal(failures.ok, false)
  assert.equal((failures.error.context.attempts as unknown[]).length, 2)
  assert.equal((await prepare('vertex', 64)).ok, false)
  assert.equal((await prepare('auto', 256, true)).ok, false)
  assert.equal(attempts.length, 7)
  renderer.dispose()
  assert.deepEqual(device.live, [])
})
test('a pinned producer rejects different surface generations, times or ticks', () => {
  const scope = { id: 'sim', generation: 0 }
  const opened = createWorldBinding({
    scope,
    clock: 'sim',
    bindings: [],
    ports: { inputs: {}, outputs: {} },
    provider: { read: () => ({ ok: true, value: {} }), dispose() {} },
  })
  assert.ok(opened.ok)
  const binding = opened.value
  assert.ok(binding.publish({ scope, at: 10, tick: 10, state: {}, outputs: [], stopped: false }).ok)
  const pin = binding.pin()
  assert.ok(pin.ok)
  const scene = world(10, 'cpu')
  for (const change of [{ scope: 'another' }, { generation: 1 }, { at: 11 }, { tick: 11 }]) {
    assert.throws(
      () => pin.value.apply({ ...scene, deformations: { ...scene.deformations!, ...change } }),
      /same commit/,
    )
  }
  assert.equal(pin.value.apply(scene).deformations, scene.deformations)
  binding.dispose()
})

test('recorded vertex inputs include authored normals, tangents and morph terms for both shader languages', async () => {
  for (const compute of [false, true]) {
    const { renderer, view } = await setup(compute, 'vertex')
    const v = await view('basis')
    const row = world(10, 'vertex').deformations!.instances[0]
    const positions = row.vertex!.positions
    const tangents = positions.map(() => [1, 0, 0, 1])
    const sample = { ...row.sample, tangents, positions: positions.map(([x, y, z]) => [x + 0.1, y, z]) }
    const vertex = {
      ...row.vertex!,
      normals: sample.normals,
      tangents,
      morphs: [{ weight: 0.5, positions: positions.map(() => [0.2, 0, 0]) }],
    }
    await v.update({ world: world(11, 'vertex', { sample, vertex }) })
    v.render(frame(11))
    const { data } = await v.capture('scene.deformations')
    const f32 = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4)
    const first = (Math.abs(f32[3]) - 2) * 4
    assert.equal(f32[first + 3], 9)
    assert.deepEqual(
      [...f32.slice(first + 12, first + 24)],
      [Math.fround(0.2), 0, 0, 0.5, 0, 0, 1, 0, 1, 0, 0, 1],
    )
    renderer.dispose()
  }
})
