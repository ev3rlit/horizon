// Match each lossless reference's raster dimensions, with the same metric
// extent and explicit seed as the CPU run. Do not crop to the gallery span.
import { render } from '@everlight/rendering'
import { frame, surfaces } from '@everlight/rendering/features'
import { createRenderer, sceneData, sceneHost } from '@everlight/rendering/host'
import { materialPreviewBake, createMaterialGraph } from '@everlight/rendering/material'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { catalogHost, catalogRevision } from '../../../../../examples/rendering/materials/catalog/index'
import { normalProfile } from './native-stats.mjs'
let device
globalThis.measureGrid = async ({ source, backend, width, height, extentM, revision }) => {
  if (revision !== catalogRevision) throw Error('catalog changed')
  if (!device)
    device = await (backend === 'webgpu' ? createWebGPUDevice() : createWebGL2Device({ timing: false }))
  if (!source.catalog.extentM.every((x, i) => x === extentM[i])) throw Error('extent change')
  const state = createMaterialGraph({ ...catalogHost, source }).read()
  if (!state.valid) throw Error('invalid material')
  const recipe = materialPreviewBake('specimen', state.plan.surface, {
    width,
    height,
    extentM,
    samples: 1,
  })
  const document = render.define(
    'sphere.bake',
    sceneData({ textureSize: 4 }),
    frame(),
    surfaces(),
    recipe.feature,
  )
  const renderer = createRenderer({ device, modules: [sceneHost()] })
  try {
    const view = await renderer.view({
      id: 'coupon',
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
    view.render({ time: 0, delta: 1 / 60 })
    await device.idle()
    const pixels = await view.capture(recipe.plane)
    if (
      pixels.width !== width ||
      pixels.height !== height ||
      pixels.channels !== 4 ||
      !(pixels.data instanceof Uint32Array)
    )
      throw Error('misregistered grid')
    if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) throw Error('requires little endian')
    const packed = new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength)
    const n = width * height,
      normal = new Uint32Array(n)
    for (let i = 0; i < n; i++) normal[i] = pixels.data[4 * i + 1]
    return {
      digest: state.digest,
      profile: normalProfile(new Uint8Array(normal.buffer), n, 4, 255, packed, 16, 3),
    }
  } finally {
    renderer.dispose()
  }
}
globalThis.closeGrid = () => {
  device?.dispose()
  device = undefined
}
