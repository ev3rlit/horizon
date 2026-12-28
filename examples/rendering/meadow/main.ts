import { createRenderer } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { grassland, habitat, world } from './scene'
import { survey } from './land'
import { flight } from './flight'
import { lens } from './camera'
import { sprigs } from './canopy'
import { patchSet } from './patches'
import { meadow } from './planting'
import { woodlandAtlas } from './woodland'
import { cutout, herbarium } from './herbarium'
import { controls } from './hud'
const el = (id: string) => document.getElementById(id)!
const status = document.body.dataset
const canvas = el('field') as HTMLCanvasElement
const query = new URLSearchParams(location.search)
const backend =
  query.get('api') === 'webgl2' || (!query.has('api') && !('gpu' in navigator)) ? 'webgl2' : 'webgpu'
const height = query.get('h') === '2160' ? 2160 : 1080
canvas.width = (height * 16) / 9
canvas.height = height
const { ui, advance } = controls(query, backend, height)
function fail(e: unknown) {
  el('busy').hidden = true
  el('error').hidden = false
  el('error').innerText = status.error = String(e)
  console.error(e)
}
async function start() {
  const [wood, device] = await Promise.all([
    woodlandAtlas(),
    backend === 'webgpu' ? createWebGPUDevice({ canvas }) : createWebGL2Device({ canvas }),
  ])
  const land = survey(meadow.seed)
  const count = land.trees.length / 4
  const state = { eye: [0, 0, 0, 0], facing: [1, 0, 1, 0] }
  const cells = patchSet(land)
  const fly = flight(land)
  if (ui.fast) ui.pose = fly(ui.time)
  const assets = {
    land,
    skeleton: wood.skeleton,
    stems: cells.stems,
    trees: cutout(wood.wood, 7),
    ground: cutout(wood.ground, 7),
    litter: cutout(wood.litter, 7),
    aerialScan: cutout(wood.aerial, 7),
    bark: cutout(wood.bark, 7),
    barkNormal: cutout(wood.normals, 7),
    twigs: cutout(sprigs(meadow.seed), 7),
    herbs: cutout(herbarium(meadow.seed), 7),
  }
  cells.update(ui.pose)
  const renderer = createRenderer({
    device,
    execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
    modules: [habitat(assets, state), cells.module],
  })
  const view = await renderer.view({
    id: 'range',
    world,
    document: grassland(count),
    camera: lens(ui.pose, land),
    size: [canvas.width, canvas.height],
  })
  let previousRevision = 0
  let frame = 0,
    previous = 0,
    begin = 0,
    samples = 0,
    stopped = false

  status.trees = String(count)
  async function step(now: number) {
    if (stopped) return
    const delta = previous ? Math.min(0.1, (now - previous) * 0.001) : 0
    if (!previous) begin = now
    previous = now
    advance(delta)
    if (ui.fast) ui.pose = fly(ui.time)
    const total = cells.update(ui.pose)
    status.instances = String(total)
    status.crowns = String(cells.forest())
    if (frame % 15 === 0) el('instances').innerText = total.toLocaleString('en-US')
    const camera = lens(ui.pose, land)
    state.eye = [ui.pose.x, camera.position[1], ui.pose.z, ui.time]
    state.facing = [Math.cos(ui.pose.yaw), -Math.sin(ui.pose.yaw), ui.wind ? meadow.wind : 0, 0]
    await view.update({ camera })
    if (stopped) return
    view.render({ time: ui.time, delta, cut: ui.revision !== previousRevision || delta > 0.09 })
    previousRevision = ui.revision
    if (!frame) {
      el('busy').hidden = true
      status.demo = 'D21'
    }
    frame++
    samples++
    status.frames = String(frame)
    status.view = String(ui.number)
    status.eye = state.eye
      .slice(0, 3)
      .map((v) => v.toFixed(3))
      .join(',')
    const gpu = device.timing()?.gpu
    status.gpu = gpu == null ? '' : String(gpu)
    if (now - begin > 500) {
      const ms = (now - begin) / samples
      el('fps').innerText = (1000 / ms).toFixed(1)
      el('interval').innerText = ms.toFixed(1) + ' ms'
      el('gpu').innerText = gpu == null ? '—' : gpu.toFixed(2) + ' ms'
      begin = now
      samples = 0
    }
    requestAnimationFrame(tick)
  }
  function tick(now: number) {
    step(now).catch(fail)
  }
  addEventListener(
    'pagehide',
    (e) => {
      if (e.persisted) return
      stopped = true
      renderer.dispose()
      device.dispose()
    },
    { once: true },
  )
  requestAnimationFrame(tick)
}
start().catch(fail)
