// A01 is the atmosphere renderer. It has no GI controls and never enters the A/B/V quality denominator.
import { output, realtime } from '@everlight/rendering/offline'
import { dataOf } from '../../../../../../packages/rendering/src/offline/frame.ts'
import { createRenderer } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import * as obs from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'

window.original = async (id, api) => {
  const v = obs.view(id)
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = v.size
  document.body.appendChild(canvas)
  const startedAtMs = performance.now()
  const device = await (api === 'webgpu' ? createWebGPUDevice : createWebGL2Device)({ canvas })
  if (device.capabilities.backend !== api) throw Error('Backend')
  const renderer = createRenderer({ device })
  let view,
    last,
    seq = 0,
    revision = 0,
    world
  const initial = performance.now()
  // The authored playback reuses a frozen world as the camera moves. Do not clone millions of vertices for a reframe.
  const frames = new WeakMap()
  const draw = async (frame) => {
    const { scene: input, options } = dataOf(frame)
    if (options.heights?.some((h) => h.curvatureBound)) throw Error('A01 needs a new cut')
    const camera = input.camera
    const changed = last !== input.world.instances
    let base = frames.get(input.world.instances)
    if (!base) {
      base = (await output(frame, realtime())).scene
      if (
        !base.document.features.some((f) => f.id === 'atmosphere') ||
        base.document.features.some((f) => f.id.startsWith('lighting.receivers'))
      )
        throw Error('A01 path')
      frames.set(input.world.instances, base)
    }
    if (changed) {
      world = { ...base.world, revision: ++revision }
      last = input.world.instances
    }
    if (!view) view = await renderer.view({ id: 'original', ...base, camera, world, scale: [1, 1] })
    else await view.update({ camera, ...(changed ? { world, document: base.document } : {}) })
    view.render({ time: frame.time, delta: 1 / 60, cut: seq > 0 && frame.time === 0 })
    seq++
    const report = view.inspect()
    const done = device.idle()
    const extent = (id) => report.resources.find((r) => r.id === id)?.size.slice(0, 2)
    const grids = {
      visibility: report.renderSize,
      depth: extent('scene.depth'),
      surface: extent('gbuffer.albedo'),
      lighting: extent('scene.color'),
      composite: extent('display.color'),
      present: [canvas.width, canvas.height],
    }
    const receipt = { submission: report.submission, epoch: view.deviceGeneration }
    return {
      grids,
      done,
      receipt,
      stats: {
        policy: 'A01',
        plan: view.plan.hash,
        submitted: report.submission,
        epoch: view.deviceGeneration,
        allocatedBytes: report.metrics['render.resource.allocated.bytes'],
        timing: report.timing,
        revision,
        changed,
      },
    }
  }
  try {
    await obs.record(v, 720, { canvas, api, draw, startedAtMs, readyAtMs: initial }, (result) => {
      window.recording = result
    })
  } finally {
    view?.dispose()
    renderer.dispose()
    device.dispose()
  }
}
