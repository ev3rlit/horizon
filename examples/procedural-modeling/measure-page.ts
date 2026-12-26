import { createWebGL2Device, type WebGL2Device } from '../../packages/rendering/src/device/webgl2'
import { createWebGPUDevice, type WebGPUDevice } from '../../packages/rendering/src/device/webgpu'
import { createRenderer, type Renderer, type RenderView } from '../../packages/rendering/src/host'
import { camera, crateSequence, documentB01, size } from './measure-scene'

type GPU = WebGL2Device | WebGPUDevice
let device: GPU
let renderer: Renderer
let view: RenderView
let lost: string | undefined
const crateFrame = crateSequence()

function identify(d: GPU) {
  if (d.language === 'wgsl') {
    const info = d.gpu.adapterInfo
    return {
      vendor: info.vendor,
      name: [info.architecture, info.device, info.description].filter(Boolean).join(' '),
      fallback: info.isFallbackAdapter,
    }
  }
  const gl = d.gpu
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  const vendor = String(gl.getParameter(ext?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR))
  const name = String(gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
  return { vendor, name, fallback: false }
}

async function open(api: 'webgl2' | 'webgpu') {
  document.body.style.margin = '0'
  const canvas = document.querySelector('canvas')!
  canvas.style.display = 'block'
  device = api === 'webgpu' ? await createWebGPUDevice({ canvas }) : await createWebGL2Device({ canvas })
  void device.lost.then((reason) => {
    lost = String(reason)
  })
  const adapter = identify(device)
  if (adapter.fallback || /swiftshader|llvmpipe/i.test(adapter.name))
    throw Error('Hardware adapter required')
  renderer = createRenderer({ device })
  return adapter
}

async function draw(revision: number) {
  if (lost !== undefined) throw Error('Lost device: ' + lost)
  const { world, geometry } = crateFrame(revision)
  if (!revision)
    view = await renderer.view({ id: 'B01', world, document: documentB01, size, camera, jitter: false })
  else await view.update({ world })
  view.render({ time: revision / 60, delta: 1 / 60 })
  const { frame, execution } = view.inspect()
  return { geometry, frame, submitted: execution.submitted }
}

Object.assign(globalThis, {
  openB01: open,
  drawB01: (revision: number) =>
    Promise.race([
      draw(revision),
      device.lost.then((reason): never => {
        throw Error('Lost device: ' + reason)
      }),
    ]),
  closeB01: async () => {
    await device.idle()
    if (lost !== undefined) throw Error('Lost device: ' + lost)
    renderer.dispose()
    device.dispose()
  },
})
export type DrawRecord = Awaited<ReturnType<typeof draw>>
export type Adapter = ReturnType<typeof identify>
