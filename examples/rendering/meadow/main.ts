import { createRenderer } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { grassland, habitat, world } from './scene'
import { survey } from './land'
import { optics } from './optics'
import { flight } from './flight'
import { lens } from './camera'
import { leafTissue } from './tissue'
import { sprigs } from './canopy'
import { patchSet } from './patches'
import { meadow, extended, readReach } from './planting'
import { woodlandAtlas } from './woodland'
import { cutout, herbarium } from './herbarium'
import { profile } from './profile'
import { walking } from './trunks'
import { controls } from './hud'
import { windBed } from './ambience'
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
const jobs = new AbortController()
const syncWind = windBed(el('ambience'), ui, jobs.signal)
export function shutdown() {
  jobs.abort()
}
async function start() {
  if (query.get('sample') === 'wilderness' || query.get('inspect') === '1') {
    const { inspect } = await import('./inspector')
    inspect(ui)
  }
  const meter = profile(query.get('record') === '1')
  // Allow for out-of-order readbacks during sustained ×8 stress. This ring
  // only holds timestamps and never throttles rendering or changes resolution.
  const options = { canvas, onTiming: meter.observe, timingCapacity: 16 }
  const [wood, device] = await Promise.all([
    woodlandAtlas(),
    backend === 'webgpu' ? createWebGPUDevice(options) : createWebGL2Device(options),
  ])
  if (jobs.signal.aborted) {
    device.dispose()
    return
  }
  const land = survey(meadow.seed)
  const count = land.trees.length / 4
  const focus = optics()
  const state = {
    optics: { generation: 0, cache: 0, fixed: 0 },
    heights: ui.heights,
    sunlight: ui.sunlight,
    eye: [0, 0, 0, 0],
    facing: [1, 0, 1, 0],
  }
  const cover = extended(readReach(query))
  const cells = patchSet(land, cover, wood.skeleton)
  status.reach = String(readReach(query))
  const walk = walking(land, wood.skeleton, cells.stands)
  let previousPose = ui.pose,
    previousHeight = ui.pose.height
  const fly = flight(land, cells.stands)
  if (ui.fast) ui.pose = fly(ui.time)
  const herbs = herbarium(meadow.seed)
  const assets = {
    land,
    skeleton: wood.skeleton,
    stems: cells.stems,
    trees: cutout(wood.wood, 7),
    tilted: cutout(wood.oblique, 7),
    ground: cutout(wood.ground, 7),
    litter: cutout(wood.litter, 7),
    aerialScan: cutout(wood.aerial, 7),
    bark: cutout(wood.bark, 7),
    barkNormal: cutout(wood.normals, 7),
    tissue: leafTissue(meadow.seed),
    cuticle: cutout(wood.cuticle, 7),
    veins: cutout(wood.veins, 7),
    twigs: cutout(sprigs(meadow.seed), 7),
    herbs: cutout(herbs.canvas, 7),
    patterns: herbs.patterns,
  }
  cells.update(ui.pose)
  const renderer = createRenderer({
    device,
    execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
    modules: [habitat(assets, state), cells.module],
  })
  const view = await renderer.view({
    id: 'range',
    onReadback: meter.onReadback,
    world,
    document: grassland(count, cover, query.get('layers') === '1', backend === 'webgpu'),
    camera: lens(ui.pose, land),
    size: [canvas.width, canvas.height],
  })
  let previousRevision = 0
  let held = '',
    repeats = 0
  let frame = 0,
    previous = 0,
    stopped = false

  status.trees = String(count)
  async function step(now: number) {
    if (stopped) return
    const started = performance.now()
    const delta = previous ? Math.min(0.1, (now - previous) * 0.001) : 0
    previous = now
    // A preset is a cut. Wheel edits made between frames still start
    // at the last rendered height. Flight has its own crown-safe guide.
    const before = {
      x: ui.pose.x,
      z: ui.pose.z,
      height: previousPose === ui.pose ? previousHeight : ui.pose.height,
    }
    advance(delta)
    syncWind()
    if (ui.fast) ui.pose = fly(ui.time)
    else {
      const moved = walk(before, ui.pose)
      ui.pose.x = moved.x
      ui.pose.z = moved.z
    }
    previousPose = ui.pose
    previousHeight = ui.pose.height
    // A stationary paused frame stops submitting after the colour history
    // converges. Inspecting it, editing or moving resumes immediately.
    if (ui.paused) {
      const key = [ui.revision, ui.pose.x, ui.pose.z, ui.pose.yaw, ui.pose.pitch, ui.pose.height].join()
      repeats = key === held ? repeats + 1 : 0
      held = key
      if (repeats >= 24) {
        if (repeats === 24) status.settled = '1'
        requestAnimationFrame(tick)
        return
      }
    } else held = ''
    status.settled = '0'
    const selectionStart = performance.now()
    const total = cells.update(ui.pose)
    const selectionMs = performance.now() - selectionStart
    status.instances = String(total)
    status.crowns = String(cells.forest())
    status.tillers = String(cells.tillers())
    status.leaves = String(cells.leaves())
    status.visibleLeaves = String(cells.visibleLeaves())
    const camera = lens(ui.pose, land)
    state.sunlight = ui.sunlight
    state.optics = focus(ui.pose)
    state.eye = [ui.pose.x, camera.position[1], ui.pose.z, ui.time]
    state.facing = [
      Math.cos(ui.pose.yaw),
      -Math.sin(ui.pose.yaw),
      ui.wind ? ui.strength : 0,
      land.shadeAtEye(ui.pose.x, ui.pose.z, ui.pose.height),
    ]
    // Native samples and cutout coverage share the stable camera in both
    // playback and pause. Motion still reprojects into the previous view.
    await view.update({ camera, jitter: false })
    if (stopped) return
    // Seed paused history from the first stationary sample. The initial
    // sample after a camera cut can still use the moving-view sky path.
    const cut =
      ui.revision !== previousRevision ||
      (ui.paused && repeats === 1) ||
      (delta > 0.09 && (!ui.paused || !state.optics.fixed))
    view.render({ time: ui.time, delta, cut })
    meter.measure({
      now,
      started,
      selectionMs,
      cut,
      view: ui.number,
      pose: ui.pose,
      wind: ui.wind,
      paused: ui.paused,
      time: ui.time,
      candidates: total,
      crowns: cells.forest(),
      casters: cells.casters(),
      report: view.inspect(),
    })
    previousRevision = ui.revision
    if (!frame) {
      el('busy').hidden = true
      status.demo = 'D21'
    }
    frame++
    status.frames = String(frame)
    status.view = String(ui.number)
    status.eye = state.eye
      .slice(0, 3)
      .map((v) => v.toFixed(3))
      .join(',')
    status.wind = String(ui.wind)
    status.paused = String(ui.paused)
    status.time = ui.time.toFixed(4)
    requestAnimationFrame(tick)
  }
  function tick(now: number) {
    step(now).catch(fail)
  }
  const close = () => {
    stopped = true
    meter.close()
    renderer.dispose()
    device.dispose()
  }
  if (jobs.signal.aborted) {
    close()
    return
  }
  jobs.signal.addEventListener('abort', close, { once: true })
  addEventListener(
    'pagehide',
    (e) => {
      if (!e.persisted) shutdown()
    },
    { signal: jobs.signal },
  )
  requestAnimationFrame(tick)
}
start().catch(fail)
