import { render } from '@everlight/rendering'
import type { Device } from '@everlight/rendering/device'
import { frame, surfaces } from '@everlight/rendering/features'
import { createRenderer, sceneData, sceneHost } from '@everlight/rendering/host'
import { materialPreviewBake } from '@everlight/rendering/material'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import {
  mapsFromPacked,
  prepareSphere,
  type SphereSession,
  type SphereBakeRequest,
  type SphereMaps,
} from './bake'

// Keep only the device between requests. Each graph owns its transient render plan,
// pipelines and fixed-size targets, independent of the interactive Three.js viewport.
let gpu: Device | undefined
export async function bakeOnDevice(
  request: SphereBakeRequest,
  session?: SphereSession,
): Promise<SphereMaps> {
  const { size, device, detail } = request
  if (!device || request.rows || request.inputs)
    throw Error('전체 정적 시편만 장치에서 계산할 수 있습니다.')
  const { plan, extentM } = prepareSphere(request, session)
  const bake = materialPreviewBake('specimen', plan.surface, {
    width: detail?.resolution ?? size,
    height: detail?.resolution ?? size,
    ...(detail && { region: detail.region }),
    extentM,
    // Average a 2 × 2 footprint in linear space at the highest inspection setting.
    samples: size === 2048 || detail ? 4 : 1,
  })
  const document = render.define(
    'sphere.bake',
    sceneData({ textureSize: 4 }),
    frame(),
    surfaces(),
    bake.feature,
  )
  const language = device === 'webgpu' ? 'wgsl' : 'glsl'
  if (gpu && gpu.language !== language) {
    gpu.dispose()
    gpu = undefined
  }
  if (!gpu) {
    const created = await (device === 'webgpu'
      ? createWebGPUDevice()
      : createWebGL2Device({ timing: false }))
    gpu = created
    void created.lost.then(() => {
      if (gpu === created) {
        gpu = undefined
        created.dispose()
      }
    })
  }
  const driver = gpu
  const renderer = createRenderer({ device: driver, modules: [sceneHost()] })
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
      // Only the inspection target needs full resolution.
      size: [4, 4],
      retain: true,
    })
    view.render({ time: 0, delta: 1 / 60 })
    await driver.idle()
    const pixels = await view.capture(bake.plane)
    if (
      pixels.width !== size ||
      pixels.height !== size ||
      pixels.channels !== 4 ||
      !(pixels.data instanceof Uint32Array)
    )
      throw Error('계산한 시편의 크기 또는 형식이 일치하지 않습니다.')
    return { ...mapsFromPacked(pixels.data, size, extentM), backend: device }
  } finally {
    renderer.dispose()
  }
}
