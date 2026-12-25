import { ThreeRenderer } from '../../../src/three/renderer'
import { Runtime } from '../../../packages/engine/src/index'
import { generate } from '../../../src/host/worker'
import { catalog } from '../host/catalog'

window.openCoast = async (limit) => {
  const canvas = document.querySelector('canvas')
  const gpu = await ThreeRenderer.create(canvas, false, true)
  gpu.resize(1280, 720)
  const engine = new Runtime(gpu, generate)
  const world = JSON.parse(catalog['10-brimvik.json'])
  if (limit) world.render.virtualGeometry.textureBudgetMiB = limit
  else world.render.materialStreaming = false
  const start = performance.now()
  if (!(await engine.load(JSON.stringify(world), { bookmark: 'strand' }))) throw Error('Cancelled')
  const loaded = performance.now() - start
  function read() {
    const {
      visible,
      instances,
      scans,
      textureBudget: b,
      pending,
      failed,
      triangles,
      missing,
    } = gpu.coastStats
    if (failed || scans.some((s) => s.mode === 'proxy') || instances < 1000)
      throw Error('Check generated coast assets')
    if (limit && (!b || b.reserved > b.limit || b.peak > b.limit)) throw Error('Budget exceeded')
    return {
      visible,
      instances,
      triangles,
      pending,
      missing,
      mib: gpu.memory.texturesSize / 2 ** 20,
      reserved: b?.reserved / 2 ** 20 || 0,
      peak: b?.peak / 2 ** 20 || 0,
      denied: b?.denied || 0,
      waiting: b?.waiting || 0,
      layers: scans.map(({ name, texture: s }) => ({
        name,
        visible: s?.projected,
        demand: s?.demand,
        target: s?.target,
        tier: s?.tier,
        weight: s?.high ?? 1,
        pending: s?.pending,
        prefetch: s?.prefetch,
        ready: s?.ready,
      })),
    }
  }
  async function settle(mark) {
    if (!engine.recall(mark)) throw Error('Unknown view')
    const t = performance.now()
    let first,
      stable,
      max = 0
    for (let i = 0; i < 360; i++) {
      engine.draw()
      await gpu.submitted()
      const row = read()
      if (!first) first = performance.now() - t
      if (!stable && !row.waiting && !row.layers.some((s) => s.pending)) stable = performance.now() - t
      max = Math.max(max, row.mib)
      if (i >= 3 && !row.pending && !row.missing)
        return { mark, first, stable, max, ...row, calls: gpu.stats.calls }
      await new Promise(requestAnimationFrame)
    }
    throw Error('Not settled: ' + JSON.stringify(read()))
  }
  window.bench = { canvas, gpu, engine, read, settle }
  return { loaded, device: gpu.device, first: await settle('strand') }
}
window.measure = async (count) => {
  const { gpu, engine, read, settle } = window.bench
  await settle('strand')
  const rows = []
  const start = performance.now()
  // Identical frame indices regardless of the browser's display refresh.
  // Include the time until the GPU queue drains, not just CPU submission.
  for (let i = 0; i < count; i++) {
    const frame = engine.frameAt(Math.floor((720 * i) / count))
    const t = performance.now()
    engine.draw(frame)
    const state = read()
    await gpu.submitted()
    rows.push({ ...state, t: t - start, ms: performance.now() - t, cpu: gpu.stats.submitMs })
  }
  return rows
}
