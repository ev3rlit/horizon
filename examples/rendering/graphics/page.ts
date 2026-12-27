import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { createRenderer } from '@everlight/rendering/host'
import type { Pixels } from '@everlight/rendering/device'
import visibility from '../../../packages/rendering/tests/gpu/lighting-visibility.scene'
import { field, joint } from '../execution/measure/probes'
import { cells } from '../execution/measure/cells'
import { day, type Day } from '../execution/measure/day'
import { meter, type Hardware } from './meter'
import { driving, type Driving } from './scene'
import { evidence } from './evidence'
import { type Api, type Height, type Mode } from './route'
import { sample } from './read'
import type { Mask, DepthPoint } from './masks'

import { motion, type TestMode } from './recovery/motion'
import { air, type AirMode } from './recovery/air'
import { survey, type Survey } from './recovery/survey'
import { turn, type PathMode } from './recovery/turn'
import { approach, type FloorMode } from './recovery/approach'
import { timedFrame, timedSequence } from './recovery/elapsed'
let price: Awaited<ReturnType<typeof sky | typeof survey>>
import { combined, type Shift } from './recovery/combined'
import { sky } from './recovery/sky'
let ride: Awaited<ReturnType<typeof combined>>
let floor: Awaited<ReturnType<typeof approach>>
let probe: Awaited<ReturnType<typeof air | typeof survey | typeof turn | typeof sky>>
let exercise: Awaited<ReturnType<typeof motion>>
let device: Hardware
let clock: ReturnType<typeof meter>
let trace: Day
let road: Driving
let lost: Promise<never>
const canvas = document.querySelector('canvas')!

function identify(d: Hardware) {
  if (d.language === 'wgsl') {
    const a = d.gpu.adapterInfo
    return {
      vendor: a.vendor,
      name: [a.architecture, a.device, a.description].filter(Boolean).join(' '),
      fallback: a.isFallbackAdapter,
    }
  }
  const gl = d.gpu,
    info = gl.getExtension('WEBGL_debug_renderer_info')
  return {
    vendor: String(gl.getParameter(info?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR)),
    name: String(gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)),
    fallback: false,
  }
}

async function checkVisibility() {
  const renderer = createRenderer({ device, modules: visibility.modules })
  try {
    const view = await renderer.view({ id: 'test', ...visibility, retain: true })
    view.render({ time: 0, delta: 0 })
    await device.idle()
    const ao = await view.capture('lighting.occlusion')
    const sun = await view.capture('test.incident')
    function texel(p: Pixels, x: number, y: number) {
      const i = (y * p.width + x) * 4
      return Array.from(p.data.slice(i, i + 4))
    }
    const flat = texel(ao, 40, 32),
      corner = texel(ao, 62, 32),
      empty = texel(ao, 64, 0)
    const unoccluded = texel(sun, 0, 0),
      occluded = texel(sun, 1, 0)
    const values = { flat, corner, empty, unoccluded, occluded }
    const match = (pair: number[], a: number, b: number) =>
      Math.abs(pair[0] - a) < 0.05 && Math.abs(pair[1] - b) < 0.05
    const pass =
      flat[3] === 1 &&
      empty[3] === 1 &&
      Math.abs(flat[0] - 0.5) < 0.005 &&
      flat[2] > 0.995 &&
      corner[3] > 0 &&
      corner[3] < 0.99 &&
      corner[0] < flat[0] &&
      match(unoccluded, 40, 50) &&
      match(occluded, 10, 12.5)
    return { pass, ...values }
  } finally {
    renderer.dispose()
  }
}

let prior = 0
const operations = {
  async open({ api, beforeFlush, batchSize }: { api: Api; beforeFlush: boolean; batchSize?: number }) {
    if (!crossOriginIsolated || devicePixelRatio !== 1) throw Error('Clock isolation or DPR mismatch')
    device =
      api === 'webgpu'
        ? await createWebGPUDevice({ canvas })
        : await createWebGL2Device({ canvas, timing: false })
    const adapter = identify(device)
    if (adapter.fallback || !adapter.vendor || /swiftshader|software|llvmpipe/i.test(adapter.name))
      throw Error('Not a hardware adapter')
    lost = device.lost.then((reason): never => {
      throw Error('Device lost: ' + reason)
    })
    void lost.catch(() => {})
    clock = meter(device, beforeFlush, batchSize)
    return {
      adapter,
      features: device.capabilities.supports,
      timer: clock.supported,
      viewport: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
      timeOrigin: performance.timeOrigin,
      browser: navigator.userAgent,
    }
  },
  async small(name: 'field' | 'sky' | 'cells' | 'visibility') {
    if (name === 'field') return field(device, true)
    if (name === 'sky') return joint(device, true)
    if (name === 'cells') return cells(device, true)
    return checkVisibility()
  },
  async openOption(scene: 'sky' | 'stones') {
    price = scene === 'sky' ? await sky(device) : await survey(device, 'stones')
  },
  async optionTime({ scene, seq }: { scene: 'sky' | 'stones'; seq: number }) {
    const { result, intervals } = await timedSequence(device, clock, scene === 'sky' ? 1 : 2, async () =>
      price.frame(seq),
    )
    const { captures, ...frame } = result
    if (Object.keys(captures).length) throw Error('Unexpected option image')
    if ('rgb' in frame) {
      const { rgb, ...values } = frame
      if (rgb) throw Error('Unexpected display read')
      return { ...values, intervals }
    }
    return { ...frame, intervals }
  },
  async closeOption() {
    price.close()
    await device.idle()
    return device.statistics
  },
  async startCombined(shift: Shift) {
    ride = await combined(device, shift, clock)
  },
  async rideFrame(seq: number) {
    return ride.frame(seq)
  },
  async endCombined() {
    ride.close()
    await device.idle()
    return device.statistics
  },
  async startApproach(mode: FloorMode) {
    floor = await approach(device, mode, clock)
  },
  async startFloorClock() {
    floor = await approach(device, 'reprojected')
  },
  async floorClock(seq: number) {
    const { result, ...clocked } = await timedFrame(device, clock, () => floor.frame(seq))
    const { captures, rgb, ...evidence } = result
    if (rgb || Object.keys(captures).length) throw Error('Timed frame read back an image')
    return { ...evidence, ...clocked }
  },
  async floorFrame(seq: number) {
    return floor.frame(seq)
  },
  async endApproach() {
    floor.close()
    await device.idle()
    return device.statistics
  },
  async startTurn(mode: PathMode) {
    probe = await turn(device, mode, clock)
  },
  async startSurvey(mode: Survey) {
    probe = await survey(device, mode, clock)
  },
  async startSky() {
    probe = await sky(device, clock)
  },
  async startAir(mode: AirMode) {
    probe = await air(device, mode, clock)
  },
  async sampleProbe(seq: number) {
    return probe.frame(seq)
  },
  async endProbe() {
    probe.close()
    await device.idle()
    return device.statistics
  },
  async startMotion(mode: TestMode) {
    exercise = await motion(device, mode, clock)
  },
  async move(seq: number) {
    return exercise.frame(seq)
  },
  async endMotion() {
    exercise.close()
    await device.idle()
    return device.statistics
  },
  async startDay(name: 'base' | 'half') {
    trace = await day(device, name, false)
    return trace.readyMs
  },
  async day(capture: boolean) {
    // day() has its own command counter. Accept time only from our outer meter.
    clock.reset(capture)
    const { data, pixels } = await trace.next(capture)
    const { seq, revision, age, position, sky, submitMs, idleMs, memory } = data
    const timing = capture ? null : await clock.finish(idleMs)
    return { seq, revision, age, position, sky, submitMs, idleMs, memory, pixels, timing }
  },
  async endDay() {
    trace.close()
    await device.idle()
    return device.statistics
  },
  async start(input: { height: Height; mode: Mode; capture: boolean }) {
    const start = performance.now()
    road = await driving(device, input.height, input.mode, input.capture)
    prior = 0
    return {
      hash: road.hash,
      instances: road.instances,
      inner: road.inner,
      readyMs: performance.now() - start,
    }
  },
  async frame(input: {
    seq: number
    height: Height
    mode: Mode
    capture: boolean
    mask?: Mask
    points?: DepthPoint[]
  }) {
    const { seq, height, mode, capture, mask, points } = input
    const start = performance.now()
    const motion = await road.prepare(seq)
    clock.reset(capture)
    const before = performance.now()
    road.draw(seq)
    const submitted = performance.now()
    await device.idle()
    const done = performance.now()
    const timing = capture ? null : await clock.finish(done - before)
    const report = evidence(road.view, height, mode, seq)
    // Some physical sky graphs split the aerial recurrence over two passes.
    // Preserve every extra reader alongside the three original observations.
    const inspection = road.view.inspect()
    const prefix = 'atmosphere.aerialPrefixes'
    if (inspection.passes.some((item) => item.pass === prefix)) {
      const extra = inspection.execution.reads!.filter(
        (r) => r.resource === 'cloud.shadowShare' && r.pass === prefix,
      )
      if (extra.length !== 1) throw Error('Expected one partial-light shadow read')
      const { pass, valid, producer, copy, next, mix, revision } = extra[0]
      if (
        !valid ||
        producer !== 'cloud.shadow' ||
        [copy, next, mix, revision].some((n, i) => n !== report.light[i])
      )
        throw Error('Partial-light shadow publication differs')
      report.shadowReads.push({ pass, valid, producer, copy, next, mix, revision })
    }
    if (canvas.width !== innerWidth || canvas.height !== innerHeight)
      throw Error('Canvas differs from viewport')
    const interval = prior ? start - prior : 0
    prior = start
    const shot = mask && points ? await sample(road.view, mask, points) : null
    return {
      ...report,
      ...motion,
      timing,
      interval,
      prepareMs: before - start,
      submitMs: submitted - before,
      idleMs: done - before,
      requestMs: done - start,
      shot,
    }
  },
  async end() {
    road.close()
    await device.idle()
    return device.statistics
  },
  async finish() {
    await device.idle()
    clock.close()
    const stats = { ...device.statistics }
    device.dispose()
    return stats
  },
}
export type Calls = typeof operations
export type Frame = Awaited<ReturnType<Calls['frame']>>
export type DayRow = Awaited<ReturnType<Calls['day']>>
Object.assign(globalThis, {
  graphics: (name: keyof Calls, input: never) => {
    const job = operations[name](input)
    return name === 'open' || name === 'finish' ? job : Promise.race([job, lost])
  },
})
