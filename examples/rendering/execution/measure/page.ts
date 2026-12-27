import { createWebGPUDevice, type WebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device, type WebGL2Device } from '@everlight/rendering/webgl2'
import { traceGround, readGround } from './gravel'
import { field, joint } from './probes'
import type { Day, Scene } from './day'
import type { TimingObservation } from '@everlight/rendering/device'
import { timingBook, type TimingBook } from './timing'

type GPU = WebGPUDevice | WebGL2Device
let device: GPU
let trace: Day
const session = crypto.randomUUID()
let generation = 0
let channel: { key: TimingBook['key']; books: TimingBook[] }
let book: TimingBook
let externalProbe = false
let receive: ((sample: TimingObservation) => void) | undefined

function identify(d: GPU) {
  if (d.language === 'wgsl') {
    const info = d.gpu.adapterInfo
    return {
      vendor: info.vendor,
      name: [info.architecture, info.device, info.description].filter(Boolean).join(' '),
      fallback: info.isFallbackAdapter,
    }
  }
  const gl = d.gpu
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  const vendor = String(gl.getParameter(ext?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR))
  const name = String(gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
  return { vendor, name, fallback: /swiftshader|llvmpipe/i.test(name) }
}

async function open([api, run]: ['webgpu' | 'webgl2', string]) {
  externalProbe = false
  const canvas = document.querySelector('canvas')!
  const start = performance.now()
  const key = { run, session, generation: ++generation }
  const books: TimingBook[] = []
  const onTiming = (sample: TimingObservation) => {
    if (externalProbe) return receive?.(sample)
    const receiver = books.find((b) => b.owns(sample.frame)) ?? books.at(-1)
    receiver?.observe(key, sample)
  }
  device =
    api === 'webgpu'
      ? await createWebGPUDevice({ canvas, onTiming })
      : await createWebGL2Device({ canvas, onTiming })
  channel = { key, books }
  device.lost.then(() => books.forEach((b) => b.finish('lost')))
  const adapter = identify(device)
  if (adapter.fallback || /swiftshader|llvmpipe/i.test(adapter.name)) throw Error('No hardware adapter')
  return {
    adapter,
    key,
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    timing:
      api === 'webgpu'
        ? { interval: 'nonempty-pass-union' }
        : {
            interval: 'whole-submission',
            inFlight: 4,
            diagnostic: { agreement: 3, overlapAbove: 1.5, separateBelow: 1.25 },
          },
    openMs: performance.now() - start,
    features: device.capabilities.supports,
    isolated: crossOriginIsolated,
  }
}

function checked<T>(job: Promise<T>) {
  return Promise.race([
    job,
    device.lost.then((reason): never => {
      throw Error('Device lost: ' + reason)
    }),
  ])
}

Object.assign(globalThis, {
  openMeter: open,
  probe: async (name: 'field' | 'sky' | 'cells') => {
    if (name === 'cells') return checked((await import('./cells')).cells(device, true))
    return name === 'field' ? checked(field(device, true)) : checked(joint(device, true))
  },
  startGravel: async ([scene, tap]: [Scene, string]) => {
    const release = traceGround(device, tap)
    let source
    try {
      const { day } = await import('./day')
      trace = await checked(day(device, scene, true))
    } finally {
      source = release()
    }
    return source
  },
  stepGravel: (tap: string) => checked(readGround(trace, tap)),
  endGravel: async () => {
    trace.close()
    await checked(device.idle())
  },
  startDay: async ([scene, retain, mask]: [Scene, boolean, boolean?]) => {
    externalProbe = false
    const { day } = await import('./day')
    book = timingBook(channel.key, device.capabilities.supports.includes('timestamps'))
    channel.books.push(book)
    const release = mask ? (await import('./yard-masks')).traceMasks(device) : undefined
    try {
      trace = await checked(day(device, scene, retain, book))
    } finally {
      release?.()
    }
    return trace.readyMs
  },
  advanceMasks: async () => checked((await import('./yard-masks')).readMasks(trace)),
  advanceDay: ([capture, last]: [boolean, boolean]) =>
    checked(
      (async () => {
        const until = performance.now() + 14500
        const frame = await trace.next(capture)
        // The final response is part of the same 15 s request. Do not draw to flush it.
        if (!last) return frame
        await book.drain(() => device.timing(), until)
        return frame
      })(),
    ),
  playDay: () =>
    checked(
      (async () => {
        const { frames } = await import('./day')
        const timestamps: number[] = []
        for (let i = 0; i < frames; i++) {
          timestamps.push(await new Promise<number>((resolve) => requestAnimationFrame(resolve)))
          await trace.next(false, true)
        }
        await device.idle()
        return timestamps
      })(),
    ),
  frameTimings: (rows: { submissions: number[]; idleMs: number }[]) =>
    rows.map((r) => book.frame(r.submissions, r.idleMs)),
  resources: () => ({ ...device.statistics }),
  readLayer: (id: string) => checked(trace.layer(id)),
  endDay: async () => {
    book.finish('expired')
    trace.close()
    await checked(device.idle())
    return { ...device.statistics }
  },
  finishMeter: async () => {
    await device.idle()
    const stats = { ...device.statistics }
    const anomalies = channel.books.map((b) => b.anomalies)
    device.dispose()
    return { stats, anomalies }
  },
})

export type DeviceInfo = Awaited<ReturnType<typeof open>>

/** Keep additional probes on the same identified device and race device loss. */
export function onMeter<T>(work: (gpu: GPU) => Promise<T>) {
  // This probe owns its submissions. Do not attribute them to the last closed day scene.
  externalProbe = true
  return checked(work(device))
}

/** Keep the original run/session/generation for a probe with its own submission ledger. */
export function measuredProbe<T>(
  work: (gpu: GPU, key: TimingBook['key']) => Promise<T>,
  observe: (sample: TimingObservation) => void,
) {
  if (receive) throw Error('Concurrent timing probes')
  receive = observe
  return onMeter((gpu) => work(gpu, channel.key)).finally(() => {
    receive = undefined
  })
}
