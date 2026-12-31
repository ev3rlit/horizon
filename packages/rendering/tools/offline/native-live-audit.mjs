// Independent full-sensor film readback. No timings from this job enter a live benchmark.
import * as tracing from '@everlight/rendering/tracing'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { scanPlayback } from '../../../../examples/rendering/spatial-scan/offline.ts'
import {
  scanLivePolicy,
  scanTracePolicy,
} from '../../../../examples/rendering/spatial-scan/trace-policy.ts'

async function digest(data) {
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
}
const channels = [
  'emission',
  'direct',
  'indirect',
  'radiance',
  'depth',
  'normal',
  'instance',
  'material',
  'albedo',
  'roughness',
  'counts',
]
async function inspect(plan, view) {
  const result = await tracing.run(plan, view ? { view, cut: true } : {})
  const { film, rgb, stats } = result
  const { width, height } = film
  tracing.verifyGrid(plan.frame.size, width, height, 'linear')
  if (film.paths !== width * height || !film.counts.every((n) => n === 1))
    throw Error('Incomplete sensor')
  const layers = {}
  for (const name of channels) layers[name] = await digest(film[name])
  layers.restored = await digest(result.restored.radiance)
  layers.rgb = await digest(rgb)
  return {
    paths: film.paths,
    layers,
    stats,
    frameKey: plan.frame.viewKey,
    source: plan.frame.sourceKey,
    policy: plan.policy,
  }
}
globalThis.measure = async ({ api, index, size }) => {
  const hardware = await (api === 'webgpu' ? createWebGPUDevice() : createWebGL2Device())
  let device
  const frames = []
  const open = scanPlayback()
  const print = scanTracePolicy(1)
  const live = scanLivePolicy(print)
  const view = tracing.view('validation')
  try {
    device = tracing.session(hardware.gpu)
    if (device.api !== api) throw Error('Unexpected API')
    for (const frame of [null, 0, 144, 184, 287]) {
      const observation = open(index === 0 ? 0 : 1, {
        detail: index === 2,
        ...(frame === null ? {} : { frame }),
      })
      tracing.verifyGrid(size, ...observation.size, 'capture')
      const plan = tracing.prepare(observation, frame === null ? print : live, { device })
      frames.push({ frame, ...(await inspect(plan, frame === null ? undefined : view)) })
      tracing.reset(view)
    }
    return { frames }
  } finally {
    await device?.dispose()
    hardware.dispose()
  }
}
