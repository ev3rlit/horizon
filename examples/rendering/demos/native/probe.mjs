// Vite compiles this entry at the gallery's app.ts path in both source trees.
import { demos } from './gallery'
import { loadScans } from './scanned'
import { outcrop } from './outcrop'
import { player } from './player'
import { explore } from './walk'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'

window.sampleNative = async ({ api, id, width, height, warm, frames }) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.style.cssText = 'display:block;width:100vw;height:100vh'
  document.body.replaceChildren(canvas)
  const observations = []
  const submissions = []
  const create = api === 'webgpu' ? createWebGPUDevice : createWebGL2Device
  const device = await create({ canvas, onTiming: (t) => observations.push(t) })
  let lost
  device.lost.then((reason) => {
    lost = reason
  })
  const begin = device.begin.bind(device)
  device.begin = (n) => {
    submissions.push(n)
    return begin(n)
  }
  const gl = api === 'webgl2' ? device.gpu : null
  const gpu = gl
    ? gl.getParameter(
        gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER,
      )
    : [
        device.gpu.adapterInfo?.vendor,
        device.gpu.adapterInfo?.architecture,
        device.gpu.adapterInfo?.description,
      ]
        .filter(Boolean)
        .join(' ')
  if (
    device.gpu.adapterInfo?.isFallbackAdapter ||
    /swiftshader|llvmpipe|software rasterizer/i.test(gpu ?? '')
  )
    throw Error('software adapter')
  const step = explore(demos.find((d) => d.id === id))
  const shade = await loadScans(id, true)
  const land = id === 1 ? await outcrop(new AbortController().signal, 'hybrid') : (x) => x
  const stage = player(device, [width, height], undefined, true)
  const rows = []
  const pending = []
  const delay = (ms = 0) => new Promise((done) => setTimeout(done, ms))
  let first
  for (let n = -warm; n < frames; n++) {
    const time = Math.max(0, n + 1) / 60
    const start = performance.now()
    const at = submissions.length
    const value = land(
      shade(step({ dt: n < 0 ? 0 : 1 / 60, time, keys: new Set(n >= 0 ? ['KeyW'] : []) })),
    )
    const result = await stage.frame(value, time, n < 0 ? 0 : 1 / 60)
    const submitted = performance.now()
    if (
      result.size[0] !== width ||
      result.size[1] !== height ||
      canvas.width !== width ||
      canvas.height !== height ||
      result.report.outputSize[0] !== width ||
      result.report.outputSize[1] !== height
    )
      throw Error('Native size mismatch ' + result.size)
    const finish = gl ? device.idle() : device.gpu.queue.onSubmittedWorkDone()
    const row = {
      n,
      time,
      eye: [...value.eye],
      fov: value.fov ?? 0.83,
      iso: value.iso ?? 190,
      render: result.report.renderSize,
      output: result.report.outputSize,
      canvas: [canvas.width, canvas.height],
      target: [...value.target],
      submission: submissions.slice(at),
      start,
      submitted,
      cpu: submitted - start,
      metrics: result.report.metrics,
      work: result.report.work,
      geometry: result.geometry,
      passes: result.passes,
      plan: result.plan,
    }
    rows.push(row)
    if (n < 0) {
      await finish
      await delay(5)
      device.timing()
      if (n === -1) {
        await device.idle()
        first = performance.now()
      }
    } else {
      pending.push(
        finish.then(() => {
          row.complete = performance.now()
        }),
      )
      if (pending.length >= 2) await pending.shift()
    }
  }
  await Promise.all(pending)
  const wall = performance.now() - first
  await device.idle()
  for (let i = 0; i < 50 && observations.length < submissions.length; i++) {
    device.timing()
    await delay(4)
  }
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  if (lost !== undefined) throw Error('device lost ' + lost)
  window.disposeNative = () => {
    stage.close()
    device.dispose()
  }
  return {
    gpu,
    ua: navigator.userAgent,
    api,
    id,
    width,
    height,
    warm,
    frames,
    wall,
    rows,
    observations,
    supports: device.capabilities.supports,
    limits: device.capabilities.limits,
  }
}
