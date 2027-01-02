import { render } from '@everlight/rendering'
import { frame, surfaces } from '@everlight/rendering/features'
import { createRenderer, sceneData, sceneHost } from '@everlight/rendering/host'
import { materialSeedHost, planMaterial } from '@everlight/rendering/material'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { unpack, grid } from './common.mjs'
const now = () => performance.now()
globalThis.generate = async ({ doc, size, repeat, extent }) => {
  const { surface, base } = unpack(doc, extent)
  const device = await createWebGPUDevice()
  const { vendor, architecture, isFallbackAdapter } = device.gpu.adapterInfo
  if (isFallbackAdapter) throw Error('software fallback')
  let modules = 0,
    pipelines = 0,
    dispatches = 0
  const stats = () => ({ modules, pipelines, dispatches })
  const originals = []
  for (const [type, name, inc] of [
    [GPUDevice, 'createShaderModule', () => modules++],
    [GPUDevice, 'createComputePipeline', () => pipelines++],
    [GPUDevice, 'createComputePipelineAsync', () => pipelines++],
    [GPUComputePassEncoder, 'dispatchWorkgroups', () => dispatches++],
  ]) {
    const fn = type.prototype[name]
    type.prototype[name] = function (...args) {
      inc()
      return fn.apply(this, args)
    }
    originals.push(() => {
      type.prototype[name] = fn
    })
  }
  const start = now()
  let renderer
  try {
    let seed = base
    const bake = planMaterial('blind', surface, {
      ...grid(size, extent),
      mode: 'baked',
      compute: 'require',
      capabilities: device.capabilities,
      budgetBytes: size * size * 64,
      frames: 1,
      visiblePixels: size * size,
      precision: 'full',
      retain: true,
      ...(base !== null && { seed: { input: 'blind.seed', base } }),
    })
    const document = render.define(
      'comparison',
      sceneData({ textureSize: 4 }),
      frame(),
      surfaces(),
      bake.feature,
    )
    renderer = createRenderer({
      device,
      modules: [sceneHost(), ...(base !== null ? [materialSeedHost(bake.seedBinding, () => seed)] : [])],
    })
    const view = await renderer.view({
      id: 'surface',
      document,
      world: {
        id: 'empty',
        revision: 1,
        meshes: [],
        textures: [],
        surfaces: [],
        instances: [],
        lights: [],
        environment: {},
      },
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
      size: [4, 4],
      retain: true,
    })
    const readyMs = now() - start,
      startState = stats()
    const captures = {},
      runs = []
    for (const offset of repeat && base !== null ? [0, 0, 1, 1, 2, 2, 0, 0, 1, 1, 0] : [0]) {
      seed = base === null ? null : base + offset
      const before = stats(),
        t = now()
      view.render({ time: runs.length / 60, delta: 1 / 60 })
      await device.idle()
      const end = now()
      const capture = !Object.hasOwn(captures, offset)
      let readMs = null
      if (capture) {
        const maps = []
        for (const plane of bake.planes) maps.push((await view.capture(plane)).data)
        readMs = now() - end
        captures[offset] = maps
      }
      runs.push({
        offset,
        executeMs: end - t,
        readMs,
        modules: modules - before.modules,
        pipelines: pipelines - before.pipelines,
        dispatches: dispatches - before.dispatches,
      })
    }
    // Chunked transfer to keep the automation transport below its message limit.
    globalThis.maps = captures
    return {
      base,
      size,
      vendor,
      architecture,
      readyMs,
      startState,
      runs,
      bytes: size * size * 64,
      offsets: Object.keys(captures),
    }
  } finally {
    renderer?.dispose()
    for (const restore of originals) restore()
  }
}
