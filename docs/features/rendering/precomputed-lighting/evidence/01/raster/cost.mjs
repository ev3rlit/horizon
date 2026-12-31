// A separate fixed-light experiment. Do not include these repeats in startup figures.
import * as webgpu from '@everlight/rendering/webgpu'
import * as webgl2 from '@everlight/rendering/webgl2'
import * as host from '@everlight/rendering/host'
import * as features from '@everlight/rendering/features'
import * as lighting from '../../../../../../../packages/rendering/tests/gpu/lighting.world.ts'
import * as room from '../../../../../../../packages/rendering/tests/gpu/lighting-room.world.ts'

globalThis.trial = async ({ api, size, frames }) => {
  const canvas = document.querySelector('canvas')
  ;[canvas.width, canvas.height] = size
  const create = api === 'webgpu' ? webgpu.createWebGPUDevice : webgl2.createWebGL2Device
  const times = new Map()
  const device = await create({ canvas, onTiming: (t) => times.set(t.frame, t) })
  if (device.capabilities.backend !== api) throw Error('wrong backend')
  const renderer = host.createRenderer({ device, modules: [host.sceneHost(), features.probeHost()] })
  const camera = { position: [0, 1.5, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1, iso: 100 }
  const white = {
    id: 'white',
    program: 'standard',
    roughness: 1,
    metallic: 0,
    baseColor: [0.5, 0.5, 0.5, 1],
  }
  let world = {
    ...room.roomWorld([white], room.walls(Array(5).fill('white'))),
    lights: [{ ...lighting.sun, illuminance: 12345 }],
  }
  const doc = lighting.lit(
    'light.cost',
    lighting.testSky,
    features.reflectionProbes({ faces: 1, bounces: 1 }),
  )
  const blocks = []
  const run = (globalThis.run = { blocks })
  let submission = 0
  try {
    const view = await renderer.view({ id: 'fixed', document: doc, size, world, camera, retain: true })
    for (let b = 0; b < frames / 6; b++) {
      const settle = b < 24
      const refresh = settle || [1, 2].includes(b % 4)
      const rows = []
      const block = { b, settle, refresh, rows }
      blocks.push(block)
      if (b) {
        // The current host observes light object identity. Only replace it in refresh blocks.
        world = {
          ...world,
          revision: world.revision + 1,
          lights: refresh ? [{ ...world.lights[0] }] : world.lights,
        }
        await view.update({ world })
      }
      for (let i = 0; i < 6; i++) {
        const start = performance.now()
        view.render({ time: 0, delta: 0 })
        await device.idle()
        const elapsed = performance.now() - start
        const report = view.inspect()
        const faces = report.metrics['render.probes.faces'] ?? 0
        const sh = report.passes.some((p) => p.pass === 'probes.harmonics' && p.state === 'ran')
        if (faces !== Number(refresh) || sh !== (refresh && i === 5))
          throw Error('unexpected probe schedule ' + b + ' ' + i + ' ' + faces + ' ' + sh)
        if (b === 0 && !i) run.grid = [report.renderSize, report.outputSize]
        rows.push({ i, submission: ++submission, faces, sh, elapsed })
      }
      if (b >= 23) {
        const coefficients = await view.capture('probes.harmonics', {
          region: { x: 0, y: 0, width: 9, height: 1 },
        })
        const screen = await view.capture('scene.color', {
          region: { x: 944, y: 524, width: 32, height: 32 },
        })
        submission += 2
        block.sh = Array.from(coefficients.data)
        block.pixelHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', screen.data)))
      }
    }
    for (const b of blocks)
      for (const row of b.rows) {
        const t = times.get(row.submission)
        row.gpu = t?.gpu ?? null
        row.missing = t?.missing ?? null
        row.probes = t?.passes
          .filter((p) => p.label.startsWith('probes.'))
          .map((p) => [p.label, p.milliseconds])
        if (row.submission === 1) run.first = t
      }
    view.dispose()
    return run
  } finally {
    renderer.dispose()
    device.dispose()
  }
}
