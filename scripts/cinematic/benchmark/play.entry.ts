/** Browser-side workload. A mark is an identity, never a presentation timestamp. */
import { photograph, portrait } from '../../../packages/rendering/tests/gpu/camera.world'
import { createRenderer, sceneHost } from '../../../packages/rendering/src/host'
import { cinematicOutput } from '../../../packages/rendering/src/integration/cinematic'
import { controls, enter, exit } from '../../../packages/engine/src/cinematic/director'
import { presentation, type Frame } from '../../../packages/engine/src/cinematic/render'
import { get, request, settings } from '../../../tests/cinematic/fixture'
import { tracking } from '../../../tests/cinematic/tracking'
import { cameraFor, worldAt } from '../../../tests/cinematic/stage'
import { instrument, now, usage, type Emit } from './instrument'
import type { Meta, Event } from '../measure'
import profile from '../../../docs/features/cinematic-engine/fixtures/02/budget.json' with { type: 'json' }

const animation = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
async function settle(frames = 5) {
  for (let j = 0; j < frames; j++) await animation()
}
const driver = globalThis as typeof globalThis & {
  calibrate: (seq: number) => Promise<void>
  sendLook: () => Promise<void>
}
async function fingerprint(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
}
function paper() {
  const marker = document.createElement('canvas')
  marker.width = 18 * 12
  marker.height = 16
  document.body.append(marker)
  const ink = marker.getContext('2d')!
  return (seq: number) => {
    const bits = 0x10001 | ((seq + 2) << 1)
    for (let k = 0; k < 18; k++) {
      ink.fillStyle = bits & (1 << k) ? '#fff' : '#000'
      ink.fillRect(k * 12, 0, 12, 16)
    }
  }
}
export function monitor() {
  const changes: { stamp: number; kind: string; value: string | boolean }[] = []
  const env = () => ({
    dpr: devicePixelRatio,
    left: screenX,
    top: screenY,
    width: screen.width,
    height: screen.height,
    innerWidth,
    innerHeight,
    visible: document.visibilityState === 'visible',
    focus: document.hasFocus(),
  })
  const initial = env()
  for (const type of ['focus', 'blur', 'resize'])
    window.addEventListener(type, () =>
      changes.push({ stamp: now(), kind: type, value: document.hasFocus() }),
    )
  document.addEventListener('visibilitychange', () =>
    changes.push({ stamp: now(), kind: 'visibility', value: document.visibilityState }),
  )
  const ledger: Partial<Event>[] = []
  const emit: Emit = (phase, data = {}) => ledger.push({ phase, stamp: now(), ...data })
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  const report = () => ({
    initial,
    final: env(),
    changes,
    ledger: ledger.slice(),
    ended: now(),
    memory: usage(),
    navigation: (performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]).map(
      (r) => [r.decodedBodySize, r.encodedBodySize, r.responseEnd],
    ),
    loads: (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter((e) => e.initiatorType === 'script')
      .map((r) => [r.decodedBodySize, r.encodedBodySize, r.responseEnd]),
  })
  return { canvas, emit, report }
}

async function play(api: Meta['api'], path: Meta['path'], frames: number[], pilot: boolean) {
  const { canvas, emit, report } = monitor()
  const pair = path === 'pair',
    seek = path === 'seek'
  const marker = paper()
  const meter = await instrument(api, canvas, emit)
  const device = meter.device
  if (device.capabilities.backend !== api) throw Error('wrong backend')
  const renderer = createRenderer({ device, modules: [sceneHost()] })
  const scene = photograph()
  const size = [1392, 600] as const,
    surface = [2088, 600] as const
  const base = { world: worldAt(0), document: scene, camera: portrait, retain: true }
  const main = await renderer.view({
    ...base,
    id: 'main',
    size,
    ...(pair ? { place: { x: 0, y: 0, canvas: surface } } : {}),
  })
  const wide = { ...portrait, position: [0, 1, 9] as const, rotation: [0, 0, 0, 1] as const, fov: 1.25 }
  const guest = pair
    ? await renderer.view({
        ...base,
        id: 'guest',
        camera: wide,
        size: [696, 300],
        place: { x: 1392, y: 0, canvas: surface },
      })
    : undefined
  const ctl = controls({ player: 'p', role: 'actor', generation: 3, owner: 'player' })
  const lease = get(enter(ctl, { owner: 'scene', channels: ['move', 'look'], generation: 3 }))
  let serial = 0
  function open() {
    serial = 0
    const config = settings(main.id, seek ? 'preview' : 'play')
    const output = cinematicOutput<Frame>(main, config.scope, (f) => ({
      world: worldAt(f.candidate.trace.tick),
      camera: cameraFor(f.pose),
      producerUs: Math.round((f.candidate.trace.tick * 1e6) / 60),
    }))
    const player = get(
      presentation(tracking, config, {
        historyStep: output.historyStep,
        async submit(f) {
          if (guest) {
            const world = worldAt(f.candidate.trace.tick)
            await guest.update({ world: { ...world, id: 'guest-world' }, camera: wide })
            guest.render({ time: f.time, delta: f.history.delta, cut: f.history.cut })
          }
          return output.submit(f)
        },
      }),
    )
    return {
      player,
      dispose() {
        player.dispose()
        output.dispose()
      },
    }
  }
  let session = open()
  async function draw(seq: number, frame: number, look = false) {
    const requested = performance.mark('cinB' + seq).startTime
    meter.start(seq, frame, requested, guest ? 2 : 1)
    const result = get(
      await session.player.present({
        ...request(frame, ++serial, seek ? 'take' : 'live', seek ? 'seek' : 'advance'),
        aspect: 2.32,
        ...(look ? { control: { mouseRad: [0.15, 0] as const } } : {}),
      }),
    )
    const clock = meter.finish()
    const { trace, receipt, history, quality, pose } = result
    if (
      trace.tick !== Math.floor((frame * 60) / 24) ||
      trace.frame !== frame ||
      trace.revision !== 7 ||
      trace.generation !== 3 ||
      receipt.submission !== clock.logical.at(-1) ||
      receipt.view !== main.id ||
      receipt.sequence !== serial ||
      quality !== 'exact' ||
      receipt.deviceGeneration !== 1 ||
      (seek && (!history.cut || history.delta !== 0))
    )
      throw Error('unexpected result ' + JSON.stringify({ trace, receipt, quality, history, clock }))
    marker(seq)
    const marked = performance.mark('cinE' + seq).startTime
    return {
      clock,
      trace,
      receipt,
      history,
      quality,
      pose,
      marked,
      heap: usage(),
      pixels: undefined as string | undefined,
      guestPixels: undefined as string | undefined,
      checked: undefined as number | undefined,
    }
  }
  async function read(row: Awaited<ReturnType<typeof draw>>) {
    const { width, height, data, channels } = await main.capture('display.color')
    if (width !== size[0] || height !== size[1]) throw Error('readback size')
    const rgb = new Uint8Array(width * height * 3)
    for (let i = 0, k = 0; i < data.length; i += channels)
      for (let c = 0; c < 3; c++) rgb[k++] = Math.round(data[i + c] * 255)
    emit('note', { bytes: data.byteLength, format: 'decoded', from: row.clock.seq })
    meter.recordTransfers()
    row.pixels = await fingerprint(rgb)
    if (guest) {
      const g = await guest.capture('display.color')
      if (g.width !== 696 || g.height !== 300) throw Error('guest readback size')
      const out = new Uint8Array(g.width * g.height * 3)
      for (let i = 0, k = 0; i < g.data.length; i += g.channels)
        for (let c = 0; c < 3; c++) out[k++] = Math.round(g.data[i + c] * 255)
      row.guestPixels = await fingerprint(out)
      meter.recordTransfers()
    }
    row.checked = now()
  }
  await animation()
  const cold = await draw(-1, 0)
  await settle()
  await driver.calibrate(-1)
  await read(cold)
  session.dispose()
  session = open()
  const warm = []
  for (let f = 0; f < (pilot ? 6 : profile.warmup[1]); f++) {
    await animation()
    const row = await draw(-2 - f, f)
    warm.push([f, row.clock.key, row.clock.submitted, row.history.cut])
  }
  await device.idle()
  session.dispose()
  session = open()
  const reset = now()
  const rows = []
  let origin = await animation()
  for (const [seq, frame] of frames.entries()) {
    if (seq > 0) {
      let at = await animation()
      if (!seek) while (at + 1 < origin + (seq * 1000) / profile.fps) at = await animation()
    }
    const row = await draw(seq, frame)
    rows.push(row)
    if (seek) {
      await settle()
      await read(row)
      await driver.calibrate(seq)
    }
  }
  let input
  if (!seek) {
    let at = await animation()
    while (at < origin + (frames.length * 1000) / profile.fps) at = await animation()
    // Let the last movie frame reach the compositor before returning control.
    await animation()
    get(exit(ctl, lease, 'normal'))
    const edge = Promise.withResolvers<number>()
    const listen = (e: KeyboardEvent) => {
      if (!e.isTrusted || e.repeat || e.code !== 'ArrowRight') return
      const received = performance.mark('cinInput').startTime
      if (get(ctl.input('look', 83, 'down')) !== 'player') throw Error('no handoff')
      edge.resolve(received)
      window.removeEventListener('keydown', listen)
    }
    window.addEventListener('keydown', listen)
    await driver.sendLook()
    const received = await edge.promise
    await animation()
    const row = await draw(frames.length, pilot ? frames.length : 2880, true)
    await settle()
    await driver.calibrate(frames.length)
    await read(row)
    input = { received, owner: ctl.owner('look'), row }
  }
  await meter.drain()
  const evidence = {
    ...report(),
    renderer: meter.renderer,
    totals: meter.totals,
    plan: tracking.digest,
    cold,
    warm,
    reset,
    origin,
    rows,
    input,
  }
  session.dispose()
  guest?.dispose()
  main.dispose()
  renderer.dispose()
  device.dispose()
  return evidence
}
Object.assign(globalThis, { play })
