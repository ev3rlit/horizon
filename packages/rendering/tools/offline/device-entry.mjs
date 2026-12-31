import { readWave } from './wave-sensor.mjs'
import { motion } from './motion.mjs'
import { recompose } from './recompose.mjs'
import { grating } from './grate.mjs'
import { readCoat } from './coat.mjs'
import { render } from '@everlight/rendering'
import { createRenderer, sceneHost } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import * as fx from '@everlight/rendering/features'
import { restoreFrame, observeCenters, output, realtime } from '@everlight/rendering/offline'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'

async function save(name, buffer) {
  const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  for (let i = 0; i < bytes.length; i += 393216) {
    let out = ''
    const end = Math.min(bytes.length, i + 393216)
    for (let j = i; j < end; j += 8192)
      out += String.fromCharCode(...bytes.subarray(j, Math.min(j + 8192, end)))
    await globalThis.record(name, btoa(out), end === bytes.length)
  }
}

globalThis.runDevice = async ({ api, name, index, mode, extra, room }) => {
  const start = performance.now()
  const canvas = document.querySelector('canvas')
  const device = await (api === 'webgpu'
    ? createWebGPUDevice({ canvas })
    : createWebGL2Device({ canvas }))
  let renderer
  try {
    if (mode === 'wave') {
      renderer = createRenderer({ device, modules: [sceneHost()] })
      return { waves: await readWave(renderer, index, extra) }
    }
    if (mode === 'coat') {
      renderer = createRenderer({ device, modules: [sceneHost()] })
      return { coat: await readCoat(renderer, index, extra === 'reopen' ? recompose : undefined) }
    }
    const types = { Float32Array, Uint32Array, Uint8Array, Uint16Array }
    const original =
      mode === 'grate'
        ? grating(extra)
        : index === 3
          ? restoreFrame(
              JSON.parse(room, (_, v) =>
                v?.bytes && types[v.array]
                  ? new types[v.array](Uint8Array.from(atob(v.bytes), (c) => c.charCodeAt(0)).buffer)
                  : v,
              ),
            )
          : scanFrame(index === 0 ? 0 : 1, { detail: index === 2 })
    const frame = extra === 'reopen' ? recompose(original) : original
    const preview = await output(frame, realtime())
    if (mode === 'motion') {
      renderer = createRenderer({ device, modules: [sceneHost()] })
      return { frame, motion: await motion(renderer, device, preview, index, save, extra) }
    }
    const precise = mode === 'center' || mode === 'grate' ? observeCenters(preview.scene) : undefined
    if (precise) console.log('Candidates', precise.triangles)
    renderer = createRenderer({ device, modules: [sceneHost(), ...(precise ? [precise.module] : [])] })
    const documentIR =
      precise?.document ??
      render.define(
        'fixed.observation',
        preview.scene.document,
        render.override(
          fx.geometry({ transition: 0, pixelError: 0, minimumPixels: 0, occlusion: false }),
        ),
        fx.surfaceObservation(),
      )
    const view = await renderer.view({
      ...preview.scene,
      id: 'fixed',
      jitter: false,
      retain: true,
      document: documentIR,
    })
    view.render({ time: preview.time, delta: 0, cut: true })
    await device.idle()
    const ready = performance.now() - start
    const hit = await view.capture(precise ? 'observation.hit' : 'geometry.hit')
    if (
      hit.width !== frame.size[0] ||
      hit.height !== frame.size[1] ||
      hit.channels !== 4 ||
      !(hit.data instanceof Float32Array)
    )
      throw Error('Unexpected readback layout')
    await save('hit', hit.data)
    if (extra === 'base') await save('base', (await view.capture('geometry.reflectance')).data)
    return { frame, ready, triangles: precise?.triangles, hit: { width: hit.width, height: hit.height } }
  } finally {
    renderer?.dispose()
    device.dispose()
  }
}
