// The generator has no reference images. Send the four linear planes to the local
// observer over a single-use, process-local endpoint. Preview bytes are never scored.
import { render } from '@everlight/rendering'
import { frame, surfaces } from '@everlight/rendering/features'
import { createRenderer, sceneData, sceneHost } from '@everlight/rendering/host'
import { materialBake, createMaterialGraph } from '@everlight/rendering/material'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { catalogHost, catalogRevision } from '../../../../../examples/rendering/materials/catalog/index'

const devices = new Map()
globalThis.bakeGrid = async ({
  source,
  backend,
  width,
  height,
  extentM,
  revision,
  digest,
  receiver,
}) => {
  if (revision !== catalogRevision || !source.catalog.extentM.every((n, i) => n === extentM[i]))
    throw Error('candidate changed')
  if (!devices.has(backend))
    devices.set(
      backend,
      await (backend === 'webgpu' ? createWebGPUDevice() : createWebGL2Device({ timing: false })),
    )
  const device = devices.get(backend)
  const graph = createMaterialGraph({ ...catalogHost, source }).read()
  if (!graph.valid || graph.digest !== digest) throw Error('graph changed')
  const recipe = materialBake('specimen', graph.plan.surface, {
    mode: 'bake',
    extentM,
    width,
    height,
    precision: 'full',
    samples: 1,
    retain: true,
  })
  const document = render.define(
    'material.coupon',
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
    const planes = []
    for (const id of recipe.planes) {
      const c = await view.capture(id)
      if (
        c.width !== width ||
        c.height !== height ||
        c.channels !== 4 ||
        !(c.data instanceof Float32Array)
      )
        throw Error('plane layout')
      planes.push(c.data)
    }
    if (planes.length !== 4 || new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1)
      throw Error('plane ordering')
    const response = await fetch(receiver, {
      body: new Blob(planes),
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(60000),
    })
    if (!response.ok) throw Error('failed transfer ' + response.status)
  } finally {
    renderer.dispose()
  }
}
globalThis.closeBakeGrid = () => {
  for (const device of devices.values()) device.dispose()
  devices.clear()
}
