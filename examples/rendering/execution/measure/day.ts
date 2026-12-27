import { render } from '@everlight/rendering'
import { atmosphere, reflectionProbes } from '@everlight/rendering/features'
import {
  createRenderer,
  inspectRender,
  type RenderView,
  type RenderWorld,
  type Camera,
} from '@everlight/rendering/host'
import { openPresentation } from '@everlight/rendering/integration'
import type { Device, Pixels } from '@everlight/rendering/device'
import wide from '../../physical/wide.scene'
import { advance, battle, take, tape } from '../battle'
import { weather } from '../valley'
import { timingBook, type TimingBook, type TimingRequest } from './timing'

const normal = { hz: 8, parts: 4, width: 320, height: 180, views: 1 }
const half = { ...normal, width: 160, height: 90 }
const hd = { ...normal, width: 1280, height: 720 }
const fullHD = { ...normal, width: 1920, height: 1080 }
const reference = { hz: 60, parts: 1 }
const whole30 = { hz: 30, parts: 1 }
export const scenes = {
  base: normal,
  rate: { ...normal, hz: 16 },
  whole: { ...normal, parts: 1 },
  whole30: { ...normal, ...whole30 },
  probe64: { ...normal, hz: 30, parts: 1, probeSize: 64 as const },
  half,
  stereo: { ...normal, views: 2 },
  reference: { ...normal, ...reference },
  referenceHalf: { ...half, ...reference },
  whole30Half: { ...half, ...whole30 },
  base720: hd,
  reference720: { ...hd, ...reference },
  whole30_720: { ...hd, ...whole30 },
  base1080: fullHD,
  reference1080: { ...fullHD, ...reference },
  whole30_1080: { ...fullHD, ...whole30 },
}
export type Scene = keyof typeof scenes
export const staticEnd = 6
export const frames = 31
const elevation = (17 * Math.PI) / 180
const azimuth = (-97 * Math.PI) / 180

// Identical held Operation input on both APIs. Nothing moves through 100 ms.
// 1.3 m more accumulated wind then raises the sun 0.026 rad and moves the eye 0.26 m.
function pose(drift: number, eye: number) {
  const motion = Math.max(0, drift - 0.2)
  const [x, y, z] = wide.camera.position
  const camera: Camera = { ...wide.camera, position: [x + motion * 0.2 + eye * 0.064, y, z] }
  const [sun, ...rest] = wide.world.lights
  if (sun.kind !== 'directional') throw Error('The day scene needs a directional sun')
  const a = elevation + motion * 0.02
  const direction: typeof sun.direction = motion
    ? [-Math.sin(azimuth) * Math.cos(a), -Math.sin(a), Math.cos(azimuth) * Math.cos(a)]
    : sun.direction
  const world: RenderWorld = { ...wide.world, lights: [{ ...sun, direction }, ...rest] }
  return { world, camera, direction }
}

function encode({ width, height, channels, data }: Pixels, size: number[]) {
  if (width !== size[0] || height !== size[1] || channels !== 4 || data.length !== width * height * 4)
    throw Error('Invalid display size')
  const bytes = new Uint8Array(data.length)
  let min = 255,
    max = 0
  for (let i = 0; i < data.length; i++) {
    const v = data[i]
    if (!(v >= 0 && v <= 1)) throw Error('Invalid display value')
    const b = (bytes[i] = Math.round(v * 255))
    if (i % 4 !== 3) {
      min = Math.min(min, b)
      max = Math.max(max, b)
    }
  }
  if (max === min) throw Error('Empty display')
  return bytes.toBase64()
}

// Instrument public commands only. Capture work starts after sampling and is not counted.
function meter(device: Device, book: TimingBook) {
  let current: TimingRequest | undefined
  const { begin, writeTexture: texture, writeBuffer: buffer } = device
  const numbers: number[] = []
  let upload = 0
  device.begin = (n) => {
    const encoder = begin.call(device, n)
    const request = current
    if (request) {
      const submit = encoder.submit.bind(encoder)
      encoder.submit = () => {
        book.submit(request, n, numbers.length, submit)
        numbers.push(n)
      }
    }
    return encoder
  }
  device.writeBuffer = (b, o, data) => {
    upload += data.byteLength
    buffer.call(device, b, o, data)
  }
  device.writeTexture = (t, r, data) => {
    upload += data.byteLength
    texture.call(device, t, r, data)
  }
  return {
    clear(request: TimingRequest) {
      current = request
      numbers.length = 0
      upload = 0
    },
    read(accepted: readonly { view: string | null; submission: number }[], wall: number) {
      book.bind(current!, numbers, accepted)
      current = undefined
      return {
        upload,
        submissions: [...numbers],
        // Only a diagnostic, never used to fill a sample.
        observed: device.timing()?.frame ?? null,
        ...book.frame(numbers, wall),
      }
    },
    close() {
      device.begin = begin
      device.writeBuffer = buffer
      device.writeTexture = texture
    },
  }
}

export async function day(
  device: Device,
  scene: Scene,
  retain = false,
  book = timingBook({ run: 'record', session: 'record', generation: 1 }, false),
) {
  const { hz, parts, width, height, views } = scenes[scene]
  const started = performance.now()
  const match = battle('east')
  const { scope, binding, op, release, failures } = weather(match, device)
  const meterOf = meter(device, book)
  const displayScope = { id: 'yardDisplay', generation: scope.generation }
  const document = render.define(
    'dayReplay',
    wide.document,
    render.override(atmosphere({ rate: hz, parts })),
    ...(scene === 'probe64'
      ? [render.override(reflectionProbes({ count: 1, distance: 60, size: scenes.probe64.probeSize }))]
      : []),
  )
  const renderer = createRenderer({ device, modules: [...wide.modules, ...binding.modules] })
  const display = take(openPresentation(displayScope, binding))
  const list: RenderView[] = []
  function close() {
    release()
    display.dispose()
    renderer.dispose()
    binding.dispose()
    match.dispose()
    meterOf.close()
  }
  try {
    const first = take(binding.pin()).apply(wide.world)
    for (let eye = 0; eye < views; eye++)
      list.push(
        await renderer.view({
          id: 'eye' + eye,
          document,
          world: first,
          camera: pose(0, eye).camera,
          size: [width, height],
          jitter: false,
          retain,
          cycleBudget: 1,
        }),
      )
    await device.idle()
  } catch (e) {
    close()
    throw e
  }
  const readyMs = performance.now() - started
  let previous = 0,
    seq = 0,
    since = 0,
    published = -1,
    inProgress = false
  return {
    readyMs,
    close,
    async layer(id: string) {
      if (!retain || seq < 1) throw Error('Layer inspection requires a retained frame')
      const { width, height, channels, data } = await list[0].capture(id)
      if (!(data instanceof Float32Array) || !data.every(Number.isFinite))
        throw Error('Invalid intermediate texture ' + id)
      const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      return { width, height, channels, bytes: bytes.toBase64() }
    },
    async next(capture: boolean, playback = false) {
      const through = Math.round((seq * 1e6) / 60)
      const step = performance.now()
      advance(match, seq, previous, through)
      const commit = match.read()
      const frame = take(binding.pin())
      const drift = frame.values['weather.drift']
      if (
        !Array.isArray(drift) ||
        Math.abs(drift[0] - commit.state.drift) > 1e-10 ||
        commit.tick !== seq * 2 ||
        frame.stamp.revision !== commit.tick + 1 ||
        op.inspect()!.evaluations !== commit.tick + 1 ||
        failures.length
      )
        throw Error('Commit mismatch ' + seq)
      const simulationMs = performance.now() - step
      if (
        seq === frames - 1 &&
        (through !== tape.final ||
          commit.state.physics !== 60 ||
          commit.state.combat !== 30 ||
          commit.state.ai !== 5 ||
          commit.state.contacts !== 2 ||
          commit.state.attacks !== 1 ||
          Math.abs(commit.state.drift - 1.5) > 1e-10)
      )
        throw Error('Bad final state')
      meterOf.clear({ display: displayScope.id, displayGeneration: displayScope.generation, seq })
      const start = performance.now()
      const { camera, world, direction } = pose(drift[0], 0)
      if (seq > staticEnd)
        for (const [eye, view] of list.entries())
          await view.update({ camera: eye ? pose(drift[0], eye).camera : camera })
      const shown = take(
        await display.render({
          world,
          seq,
          time: seq / 60,
          delta: seq ? 1 / 60 : 0,
          views: list,
          committedThrough: through,
          cycleBudget: seq ? 1 : 0,
        }),
      )
      const submitted = performance.now()
      if (!playback) await device.idle()
      const idleMs = playback ? null : performance.now() - start
      const measured = meterOf.read(shown.group.submissions, idleMs ?? 0)
      const report = list[0].inspect()
      const memory = seq === 0 || seq === frames - 1 ? inspectRender(list[0], 'memory') : null
      const cycles = [...shown.group.cycles, ...report.execution.cycles]
      const sky = cycles.find((c) => c.id === 'atmosphere.sky')
      if (
        !sky ||
        sky.completed === null ||
        shown.inputTick !== commit.tick ||
        shown.group.views.length !== views ||
        shown.execution.notices.length !== 1 ||
        report.execution.warnings.length ||
        (list.length > 1 && list[1].inspect().execution.warnings.length)
      )
        throw Error(
          'Submission mismatch ' + JSON.stringify({ seq, cycles, warnings: report.execution.warnings }),
        )
      if (!inProgress && sky.parts) since = seq
      if (sky.completed === seq) published = since
      inProgress = sky.part !== 0
      if (published < 0) throw Error('No complete sky')
      const read = performance.now()
      const pixels = capture ? encode(await list[0].capture('display.color'), [width, height]) : null
      const right =
        capture && list.length > 1
          ? encode(await list[1].capture('display.color'), [width, height])
          : null
      if (right && right === pixels) throw Error('The offset camera returned the same picture')
      const data = {
        seq,
        through,
        tick: commit.tick,
        revision: frame.stamp.revision,
        drift: drift[0],
        position: camera.position,
        direction,
        sky,
        published,
        age: seq - published,
        simulationMs,
        submitMs: submitted - start,
        idleMs,
        readbackMs: capture ? performance.now() - read : null,
        renderSize: report.renderSize,
        outputSize: report.outputSize,
        cycles,
        activePasses: report.passes
          .filter((p) => p.state === 'ran' || p.state === 'part')
          .map((p) => p.pass),
        memory: memory && {
          estimated: memory.estimatedBytes,
          renderer: memory.rendererBytes,
          withoutSharing: memory.withoutSharing,
        },
        ...measured,
      }
      seq++
      previous = through
      return { data, pixels, right }
    },
  }
}
export type Day = Awaited<ReturnType<typeof day>>
export type Frame = Awaited<ReturnType<Day['next']>>['data']
