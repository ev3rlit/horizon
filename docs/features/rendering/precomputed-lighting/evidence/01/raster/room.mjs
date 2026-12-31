// Controlled challenge: change the sun halfway through the six faces. GPU-only diagnostic.
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { createRenderer, sceneHost } from '@everlight/rendering/host'
import * as features from '@everlight/rendering/features'
import * as lighting from '../../../../../../../packages/rendering/tests/gpu/lighting.world.ts'
import * as room from '../../../../../../../packages/rendering/tests/gpu/lighting-room.world.ts'
const white = {
  id: 'white',
  program: 'standard',
  roughness: 1,
  metallic: 0,
  baseColor: [0.5, 0.5, 0.5, 1],
}
const camera = { position: [0, 1.5, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1, iso: 100 }
globalThis.trial = async ({ api, size }) => {
  const canvas = document.querySelector('canvas')
  ;[canvas.width, canvas.height] = size
  const create = api === 'webgpu' ? createWebGPUDevice : createWebGL2Device
  const times = []
  const device = await create({ canvas, onTiming: (t) => times.push(t) })
  const renderer = createRenderer({ device, modules: [sceneHost(), features.probeHost()] })
  const tests = []
  let submission = 0
  const run = (globalThis.run = { tests, size })
  try {
    for (const name of ['base', 'dim', 'mixed', 'bright', 'dim2', 'always']) {
      const base = name === 'base'
      const extra = base
        ? []
        : [features.reflectionProbes({ bounces: 1, faces: 1, always: name === 'always' })]
      const doc = lighting.lit('light.room', lighting.testSky, ...extra)
      const w = room.roomWorld([white], room.walls(Array(5).fill('white')))
      const lit = (illuminance) => ({ ...w, id: name, lights: [{ ...lighting.sun, illuminance }] })
      const world = lit(['bright', 'mixed'].includes(name) ? 90000 : 12345)
      const view = await renderer.view({ id: name, size, camera, document: doc, world, retain: true })
      const rows = []
      const test = { name, rows }
      tests.push(test)
      for (let i = 0; i < 42; i++) {
        if (name === 'mixed' && i === 3) await view.update({ world: { ...lit(12345), revision: 2 } })
        const start = performance.now()
        view.render({ time: i / 60, delta: 1 / 60 })
        await device.idle()
        const elapsed = performance.now() - start
        const report = view.inspect()
        const passes = report.passes.filter((p) => p.state === 'ran').map((p) => p.pass)
        rows.push({
          i,
          elapsed,
          faces: report.metrics['render.probes.faces'] ?? 0,
          sh: passes.includes('probes.harmonics'),
          submission: ++submission,
        })
        if (!base && [6, 41].includes(i)) {
          const c = await view.capture('probes.harmonics', {
            region: { x: 0, y: 0, width: 9, height: 1 },
          })
          const image = await view.capture('scene.color', {
            region: { x: 944, y: 524, width: 32, height: 32 },
          })
          submission += 2 // Each view.capture uses its own device submission number.
          const y = []
          for (let j = 0; j < image.data.length; j += 4)
            y.push(image.data[j] * 0.2126 + image.data[j + 1] * 0.7152 + image.data[j + 2] * 0.0722)
          test['read' + i] = {
            coefficients: [...c.data],
            meanY: y.reduce((a, b) => a + b, 0) / y.length,
          }
        }
      }
      view.dispose()
    }
    for (const t of tests)
      for (const r of t.rows) {
        const m = times.find((t) => t.frame === r.submission)
        r.gpu = m?.gpu ?? null
        r.passCount = m?.passes.length ?? 0
      }
    return run
  } finally {
    renderer.dispose()
    device.dispose()
  }
}
