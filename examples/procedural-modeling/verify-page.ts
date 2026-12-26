import { createWebGL2Device, type WebGL2Device } from '../../packages/rendering/src/device/webgl2'
import { createWebGPUDevice, type WebGPUDevice } from '../../packages/rendering/src/device/webgpu'
import type { Pose, Subject } from './verify-scene'
import { startView } from './verify-view'

let device: WebGL2Device | WebGPUDevice
let view: Awaited<ReturnType<typeof startView>>
let lost: string | undefined

async function open(api: 'webgl2' | 'webgpu') {
  document.body.style.margin = '0'
  const canvas = document.querySelector('canvas')!
  canvas.style.display = 'block'
  device = api === 'webgpu' ? await createWebGPUDevice({ canvas }) : await createWebGL2Device({ canvas })
  void device.lost.then((reason) => {
    lost = reason
  })
  if (device.language === 'wgsl') {
    const { vendor, architecture, device: name, description, isFallbackAdapter } = device.gpu.adapterInfo
    if (isFallbackAdapter) throw Error('Hardware adapter required')
    return [vendor, architecture, name, description].filter(Boolean).join(' ')
  }
  const gl = device.gpu
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  return String(gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
}

async function checked<T>(start: () => Promise<T>) {
  if (lost !== undefined) throw Error('Device lost: ' + lost)
  return Promise.race([
    start(),
    device.lost.then((reason): never => {
      throw Error('Device lost: ' + reason)
    }),
  ])
}

Object.assign(globalThis, {
  openInspection: open,
  startInspection: (subject: Subject) =>
    checked(async () => {
      view = await startView(device, subject)
    }),
  drawInspection: (pose: Pose) => checked(() => view.draw(pose)),
  endInspection: () => checked(async () => view.finish()),
  closeInspection: async () => {
    await checked(() => device.idle())
    device.dispose()
  },
})
