import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { meter, type Hardware } from './meter'
import type { Api } from './route'

export let device: Hardware
export let clock: ReturnType<typeof meter>
let lost: Promise<never>
export const canvas = document.querySelector('canvas')!

function identify(d: Hardware) {
  if (d.language === 'wgsl') {
    const a = d.gpu.adapterInfo
    return {
      vendor: a.vendor,
      name: [a.architecture, a.device, a.description].filter(Boolean).join(' '),
      fallback: a.isFallbackAdapter,
    }
  }
  const gl = d.gpu,
    info = gl.getExtension('WEBGL_debug_renderer_info')
  return {
    vendor: String(gl.getParameter(info?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR)),
    name: String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)),
    fallback: false,
  }
}

export const hardware = {
  async open({ api, beforeFlush, batchSize }: { api: Api; beforeFlush: boolean; batchSize?: number }) {
    if (!crossOriginIsolated || devicePixelRatio !== 1) throw Error('Clock isolation or DPR mismatch')
    device =
      api === 'webgpu'
        ? await createWebGPUDevice({ canvas })
        : await createWebGL2Device({ canvas, timing: false })
    const adapter = identify(device)
    if (adapter.fallback || !adapter.vendor || /swiftshader|software|llvmpipe/i.test(adapter.name))
      throw Error('Not a hardware adapter')
    lost = device.lost.then((reason): never => {
      throw Error('Device lost: ' + reason)
    })
    void lost.catch(() => {})
    clock = meter(device, beforeFlush, batchSize)
    return {
      adapter,
      features: device.capabilities.supports,
      timer: clock.supported,
      viewport: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
      timeOrigin: performance.timeOrigin,
      browser: navigator.userAgent,
    }
  },
  async finish() {
    await device.idle()
    clock.close()
    const stats = { ...device.statistics }
    device.dispose()
    return stats
  },
}

export function expose<T extends Record<string, (input: never) => unknown>>(operations: T) {
  Object.assign(globalThis, {
    graphics: (name: keyof T, input: never) => {
      const job = operations[name](input)
      return name === 'open' || name === 'finish' ? job : Promise.race([job, lost])
    },
  })
}
