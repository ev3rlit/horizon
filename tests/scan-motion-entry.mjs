import { ThreeRenderer } from '../src/three/renderer'
import { Runtime } from '../src/engine/index'
import { generate } from '../src/host/worker'
import { catalog } from '../examples/studio/host/catalog'
import { matterhornPass, rockViews } from '../examples/studio/host/matterhorn-rocks'

window.startStudy = async (mode) => {
  const canvas = document.querySelector('canvas')
  const gpu = await ThreeRenderer.create(canvas, false, true)
  gpu.resize(1280, 720)
  const engine = new Runtime(gpu, generate)
  const source = matterhornPass(catalog['09-matterhorn.json'], 'virtual', false, mode)
  if (!(await engine.load(source, { bookmark: 'ridge' }))) throw Error('Cancelled')
  const frame = engine.frameAt(198)
  const { eye, target, fov } = rockViews.find((b) => b.id === 'ridge')
  function draw(d) {
    frame.pose = { eye: eye.map((v, i) => target[i] + ((v - target[i]) * d) / 50), target, fov }
    engine.draw(frame)
    const vg = gpu.virtualGeometry
    if (vg.failed) throw Error('Stream error')
    return {
      mib: gpu.memory.texturesSize / 2 ** 20,
      scans: vg.scans.map((s) => s.texture),
      pending: vg.pending + vg.missing,
    }
  }
  async function settle(d) {
    for (let i = 0; i < 360; i++) {
      const state = draw(d)
      await gpu.submitted()
      if (i >= 3 && !state.pending) return state
      await new Promise(requestAnimationFrame)
    }
    throw Error('Not settled')
  }
  await settle(50)
  // Exercise each texture and geometry path once before timing.
  for (const d of [10, 2, 10, 50]) await settle(d)
  window.study = { engine, gpu, canvas, draw, settle }
  return gpu.device
}

window.runRoute = async (speed) => {
  const { gpu, draw, settle } = window.study
  await settle(50)
  const samples = []
  // Inbound and outbound use the same positions and fixed illumination.
  const near = 8 / speed
  const knots = [
    [0, 50],
    [4, 10],
    [4 + near, 2],
    [5 + near, 2],
    [5 + near * 2, 10],
    [9 + near * 2, 50],
    [10 + near * 2, 50],
  ]
  let k = 1
  const start = performance.now()
  do {
    await new Promise(requestAnimationFrame)
    const t = performance.now() - start
    while (k < knots.length - 1 && t > knots[k][0] * 1000) k++
    const [t0, a] = knots[k - 1],
      [t1, b] = knots[k]
    const distance = a + (b - a) * Math.min(1, (t / 1000 - t0) / (t1 - t0))
    const state = draw(distance)
    const row = { t, distance, ...state, cpu: gpu.stats.submitMs }
    const last = samples.at(-1)
    if (
      last &&
      state.scans.some((s, i) => s.tier !== last.scans[i].tier || s.target !== last.scans[i].target)
    ) {
      gpu.submitted().then(() => {
        row.completed = performance.now() - start
      })
    }
    samples.push(row)
  } while (samples.at(-1).t < knots.at(-1)[0] * 1000)
  await gpu.submitted()
  return samples
}
