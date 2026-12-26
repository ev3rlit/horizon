import { createWebGPUDevice, type WebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device, type WebGL2Device } from '@everlight/rendering/webgl2'
import { field, joint } from './probes'
import type { Day, Scene } from './day'

type GPU = WebGPUDevice | WebGL2Device
let device: GPU
let trace: Day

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
  return { vendor, name, fallback: /swiftshader|llvmpipe/i.test(name) }
}

async function open(api: 'webgpu' | 'webgl2') {
  const canvas = document.querySelector('canvas')!
  const start = performance.now()
  device = api === 'webgpu' ? await createWebGPUDevice({ canvas }) : await createWebGL2Device({ canvas })
  const adapter = identify(device)
  if (adapter.fallback || /swiftshader|llvmpipe/i.test(adapter.name)) throw Error('No hardware adapter')
  return {
    adapter,
    openMs: performance.now() - start,
    features: device.capabilities.supports,
    isolated: crossOriginIsolated,
  }
}

function checked<T>(job: Promise<T>) {
  return Promise.race([
    job,
    device.lost.then((reason): never => {
      throw Error('Device lost: ' + reason)
    }),
  ])
}

Object.assign(globalThis, {
  openMeter: open,
  probe: async (name: 'field' | 'sky' | 'cells') => {
    if (name === 'cells') return checked((await import('./cells')).cells(device, true))
    return name === 'field' ? checked(field(device, true)) : checked(joint(device, true))
  },
  startDay: async ([scene, retain]: [Scene, boolean]) => {
    const { day } = await import('./day')
    trace = await checked(day(device, scene, retain))
    return trace.readyMs
  },
  advanceDay: (capture: boolean) => checked(trace.next(capture)),
  readLayer: (id: string) => checked(trace.layer(id)),
  endDay: async () => {
    trace.close()
    await device.idle()
    return { ...device.statistics }
  },
  finishMeter: async () => {
    await device.idle()
    const stats = { ...device.statistics }
    device.dispose()
    return stats
  },
})
