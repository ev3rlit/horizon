// The GPU timing interval ends at completion of commands including present.
// No capture or CPU readback runs inside a frame interval.
import { createRenderer, sceneHost } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { output, realtime } from '@everlight/rendering/offline'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { track } from './budget-resources.mjs'

async function observe(view, size, n) {
  const { data, width, height, channels } = await view.capture('display.color')
  if (!(data instanceof Float32Array) || channels !== 4 || width !== size[0] || height !== size[1])
    throw Error('Unexpected displayed dimensions')
  let min = Infinity,
    max = -Infinity,
    sum = 0
  for (let offset = 0; offset < data.length; offset += 4) {
    for (let c = 0; c < 3; c++) {
      const v = data[offset + c]
      min = Math.min(min, v)
      max = Math.max(max, v)
      sum += v
    }
  }
  if (!Number.isFinite(sum) || max - min < 0.01) throw Error('Invalid display')
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const sha256 = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return { n, width, height, min, max, mean: sum / (width * height * 3), sha256 }
}

globalThis.measure = async ({ api, index, still, clip }) => {
  const canvas = document.querySelector('canvas')
  const book = track(api, canvas)
  let adapter
  if (api === 'webgpu') {
    const request = GPUAdapter.prototype.requestDevice
    GPUAdapter.prototype.requestDevice = function (...args) {
      const { vendor, architecture, device, description, isFallbackAdapter } = this.info
      adapter = { vendor, architecture, device, description, isFallbackAdapter }
      if (isFallbackAdapter) throw Error('Unexpected software adapter')
      return request.apply(this, args)
    }
  }
  const start = performance.now()
  const frame = scanFrame(index === 0 ? 0 : 1, {
    detail: index === 2,
    time: still.seconds,
    travel: still.travel,
  })
  const device = await (api === 'webgpu'
    ? createWebGPUDevice({ canvas })
    : createWebGL2Device({ canvas }))
  let renderer, lost
  device.lost.then((reason) => {
    lost = reason
  })
  try {
    if (api === 'webgl2') {
      const gl = canvas.getContext('webgl2')
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      adapter = { renderer: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) }
    }
    const { scene } = await output(frame, realtime())
    renderer = createRenderer({ device, modules: [sceneHost()] })
    const view = await renderer.view({ ...scene, id: 'survey.live', retain: true, jitter: false })
    const viewS = (performance.now() - start) / 1000
    const prepared = book.snapshot()
    const elapsedMs = [],
      samples = []
    let prepareS
    for (let n = 0; n < clip.count; n++) {
      book.step(n)
      const before = performance.now()
      view.render({ time: n / clip.fps, delta: n ? 1 / clip.fps : 0, cut: n === 0 })
      await device.idle()
      const end = performance.now()
      if (n === 0) prepareS = (end - start) / 1000
      elapsedMs.push(end - before)
      if (
        lost !== undefined ||
        book.snapshot().presents !== n + 1 ||
        canvas.width !== frame.size[0] ||
        canvas.height !== frame.size[1]
      )
        throw Error('Presentation failed at ' + n + ' ' + JSON.stringify(book.snapshot()))
      if (n === 144 || n === clip.count - 1) samples.push(await observe(view, frame.size, n))
    }
    if (api === 'webgl2') {
      const gl = canvas.getContext('webgl2')
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error('WebGL fault')
    }
    return {
      frame,
      camera: scene.camera,
      adapter,
      viewS,
      prepareS,
      elapsedMs,
      samples,
      prepared,
      resources: book.snapshot(),
      changes: book.changes.slice(),
    }
  } finally {
    renderer?.dispose()
    device.dispose()
  }
}
