// Browser entry for the optional WebGPU check in material.mjs.
import { render } from '@everlight/rendering'
import { frame, surfaces } from '@everlight/rendering/features'
import { createRenderer, sceneData, sceneHost } from '@everlight/rendering/host'
import {
  materialSeedHost,
  materialPairBake,
  materialPrimitives,
  restoreMaterialGraph,
} from '@everlight/rendering/material'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'

globalThis.checkMaterialPair = async ({ doc, request, seeds }) => {
  const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
  const state = restoreMaterialGraph(doc.bundle, host, doc.bundle.digest).read()
  if (!state.valid) throw Error('Invalid calibration graph')
  let seed = seeds[0]
  const bake = materialPairBake(
    'probe',
    state.plan.surface,
    {
      ...doc.render,
      seed: { input: 'probe.seed', base: seed },
    },
    request,
  )
  const document = render.define(
    'probe.run',
    sceneData({ textureSize: 4 }),
    frame(),
    surfaces(),
    bake.feature,
  )
  const device = await createWebGPUDevice()
  const renderer = createRenderer({
    device,
    modules: [sceneHost(), materialSeedHost(bake.seedBinding, () => seed)],
  })
  try {
    if (device.gpu.adapterInfo.isFallbackAdapter) throw Error('Software fallback')
    const view = await renderer.view({
      id: 'probe',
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
    const rows = []
    for (const next of seeds) {
      seed = next
      view.render({ time: rows.length / 60, delta: 1 / 60 })
      await device.idle()
      const ran = view
        .inspect()
        .passes.filter((p) => p.pass.startsWith('probe.pair.') && p.state === 'ran').length
      const result = bake.decode((await view.capture(bake.plane)).data)
      rows.push({ seed, ran, count: result.count, mean: result.mean, correlation: result.correlation })
    }
    return { stages: bake.stages, rows }
  } finally {
    renderer.dispose()
  }
}
