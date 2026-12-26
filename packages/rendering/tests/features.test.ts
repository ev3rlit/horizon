import assert from 'node:assert/strict'
import { test } from 'node:test'
import { frame, present, simpleToneMap } from '../src/features'
import { createRecordingDevice } from '../src/device/recording'
import { compilePlan, feature, pass, read, render, wgsl, write } from '../src/index'
import { inspectRender, inspectRenderResult, sceneHost } from '../src/host'
import { codeOf, run, setup } from './host-kit'
import { cameraAt, document as foundation, fieldWorld, meterHost } from './gpu/foundation.scene'

const open = (change: object = {}) => {
  const kit = setup({ modules: [sceneHost(), meterHost] })
  return {
    ...kit,
    view: () =>
      kit.view({
        document: foundation,
        world: fieldWorld(),
        camera: cameraAt(),
        size: [64, 32],
        ...change,
      }),
  }
}

test('A new pass joins the standard frame as a feature and nothing else changes', () => {
  const tint = feature(
    'mine.tint',
    { category: 'output', description: 'Darkens the scene by half before tone mapping.' },
    pass.image('mine.tint', {
      reads: [read('scene.resolved', { as: 'source', stage: 'resolve' })],
      writes: [write('scene.resolved', { as: 'color', stage: 'bloom' })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          return Out(textureLoad(source, vec2i(id.xy), 0) * 0.5);
        }
      `,
    }),
  )
  const { capabilities } = createRecordingDevice()
  const before = compilePlan(foundation, capabilities).passes.map((item) => item.pass.id)
  const after = compilePlan(
    { ...foundation, features: [...foundation.features, tint] },
    capabilities,
  ).passes.map((item) => item.pass.id)
  assert.deepEqual(after.filter((id) => id !== 'mine.tint').sort(), [...before].sort())
  assert.ok(after.indexOf('resolve.bilinear') < after.indexOf('mine.tint'))
  assert.ok(after.indexOf('mine.tint') < after.indexOf('toneMapping.simple'))
})

test('Every debug view of the frame compiles and draws, in WGSL and in GLSL without compute shaders', async () => {
  for (const compute of [true, false]) {
    const { device, renderer, view } = setup({
      modules: [sceneHost(), meterHost],
      recording: { compute },
    })
    assert.equal(device.capabilities.supports.includes('compute'), compute)
    assert.equal(device.language, compute ? 'wgsl' : 'glsl')
    const shown = await view({ document: foundation, world: fieldWorld(), camera: cameraAt() })
    for (const id of ['depth', 'normal', 'albedo', 'roughness', 'metallic', 'motion']) {
      await shown.show(id)
      run(shown)
      assert.equal(shown.inspect().passes.at(-1)?.state, 'ran', id)
    }
    renderer.dispose()
  }
})

test('The standard textures cost nothing until a pass uses them', () => {
  const { capabilities } = createRecordingDevice()
  const last = feature(
    'last',
    { category: 'output', description: 'Fills the screen.' },
    pass.image('last', {
      writes: [write('display.color', { as: 'color', stage: 'toneMapping' })],
      program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(1.0)); }',
    }),
  )
  const unused = compilePlan(render.define('unused', frame(), last, present()), capabilities)
  assert.deepEqual(
    unused.resources.map((item) => item.resource.id),
    ['display.color'],
  )
})

test('Options of the standard features are checked', () => {
  assert.throws(() => frame({ depthHistory: 9 }), codeOf('render.parameter'))
  assert.throws(() => simpleToneMap({ white: 0 }), codeOf('render.parameter'))
  assert.match(JSON.stringify(simpleToneMap({ curve: 'linear' })), /saturate/)
  assert.doesNotMatch(JSON.stringify(simpleToneMap({ curve: 'linear' })), /u\.white/)
})

test('Views share a canvas and keep to their place', async () => {
  const kit = open({ place: { x: 10, y: 5, canvas: [200, 100] } })
  run(await kit.view())
  assert.deepEqual(kit.all('present').at(-1)?.to, { x: 10, y: 5, width: 64, height: 32 })
  assert.deepEqual(kit.device.surfaceSize, [200, 100])
  for (const [place, code] of [
    [{ x: 150, y: 0, canvas: [200, 100] }, 'render.viewPlace'],
    [{ x: 0.5, y: 0, canvas: [200, 100] }, 'render.viewPlace'],
    [{ x: 0, y: 0, canvas: [0, 100] }, 'render.viewSize'],
  ] as const)
    await assert.rejects(open({ place }).view(), codeOf(code))
})

test('A budget limits how many passes of cycles a frame runs', async () => {
  const perFrame = async (cycleBudget?: number) => {
    const kit = open({ cycleBudget })
    const view = await kit.view()
    const count = () => kit.work('test.skyMake').length + kit.work('test.skyScale').length
    return Array.from({ length: 40 }, (_, i) => {
      const before = count()
      // At 20 frames per second the cycle needs two parts in some frames to keep its rate.
      view.render({ time: i / 20, delta: 1 / 20 })
      return count() - before
    })
  }
  const [first, ...later] = await perFrame(1)
  assert.equal(first, 2, 'the first result is needed at once')
  assert.equal(Math.max(...later), 1)
  assert.equal(Math.max(...(await perFrame()).slice(1)), 2)
  assert.equal(Math.max(...(await perFrame(0)).slice(1)), 0)
  await assert.rejects(open({ cycleBudget: 1.5 }).view(), codeOf('render.cycleBudget'))
})

test('An inspection gives the state, the storage and the times of the last frame', async () => {
  const kit = open()
  const view = await kit.view()
  const before = inspectRender(view)
  assert.ok(before.passes.every((item) => item.state === null && item.gpu === null))
  assert.equal(before.timings.cpu, null)
  run(view, 3)
  const now = inspectRender(view)
  assert.deepEqual(JSON.parse(JSON.stringify(now)), now)
  assert.equal(now.timings.frame, 2)
  assert.ok(now.passes.some((item) => item.state === 'ran'))
  assert.deepEqual(inspectRender(view, 'memory'), now.memory)
  const parts = now.memory.allocations.reduce((sum, item) => sum + item.estimatedBytes, 0)
  for (const groups of [now.memory.features, now.memory.lifetimes])
    assert.equal(
      groups.reduce((sum, item) => sum + item.estimatedBytes, 0),
      parts,
    )
  assert.equal(now.memory.estimatedBytes, parts)
  // Every resource is in exactly one allocation.
  const named = now.memory.allocations.flatMap((item) => item.resources)
  assert.equal(new Set(named).size, named.length)
  assert.throws(() => inspectRender(view, 'colour' as 'graph'), codeOf('render.unknownTopic'))
  await view.show('depth')
  view.dispose()
  assert.equal(inspectRenderResult(view).ok, false)
})
