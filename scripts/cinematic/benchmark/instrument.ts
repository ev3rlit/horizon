/** Test-only timing adapter. The logical views share one device encoder per display sample. */
import { createWebGPUDevice } from '../../../packages/rendering/src/device/webgpu'
import { createWebGL2Device } from '../../../packages/rendering/src/device/webgl2'
import type { Encoder, TimingObservation } from '../../../packages/rendering/src/device/types'
import type { Event, Meta } from '../measure'

export const now = () => performance.now()
export type Emit = (phase: Event['phase'], data?: Partial<Event>) => void
export type ClockRow = {
  key: number
  frame: number
  seq: number
  logical: number[]
  presents: number
  flushes: number
  requested: number
  encoded: number
  submitted: number
  completed?: number
  resolved?: number
  timing?: TimingObservation
  duplicate?: boolean
}
export function usage() {
  const heap = (
    performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }
  ).memory
  return heap ? [heap.usedJSHeapSize, heap.totalJSHeapSize] : null
}

// Measure actual native transfers, including the device's own uniform ring.
// Pixel-pack and other device-to-device copies are not CPU uploads.
function transfers(api: Meta['api']) {
  const cumulative: Record<string, number> = {}
  let fetched = 0
  const add = (name: string, n: number) => {
    if (!Number.isSafeInteger(n) || n < 0) throw Error('Bad byte count for ' + name)
    cumulative[name] = (cumulative[name] ?? 0) + n
  }
  type Native = Record<string, (...args: unknown[]) => unknown>
  const tap = (target: object, fn: string, count: (a: unknown[]) => number) => {
    const obj = target as Native,
      method = obj[fn]
    obj[fn] = function (...args: unknown[]) {
      const result = method.apply(this, args)
      add(fn, count(args))
      return result
    }
  }
  const bytes = (src: unknown, start = 0, n?: number) => {
    if (!ArrayBuffer.isView(src) && !(src instanceof ArrayBuffer)) return 0
    const stride = 'BYTES_PER_ELEMENT' in src ? Number(src.BYTES_PER_ELEMENT) : 1
    return n ? n * stride : src.byteLength - start * stride
  }
  if (api === 'webgpu') {
    const mapped = new WeakSet<GPUBuffer>()
    const create = GPUDevice.prototype.createBuffer
    GPUDevice.prototype.createBuffer = function (d) {
      const buffer = create.call(this, d)
      if (d.mappedAtCreation) mapped.add(buffer)
      return buffer
    }
    const range = GPUBuffer.prototype.getMappedRange
    GPUBuffer.prototype.getMappedRange = function (...args) {
      const bytes = range.apply(this, args)
      if (mapped.has(this)) add('mappedAtCreation', bytes.byteLength)
      else fetched += bytes.byteLength
      return bytes
    }
    tap(GPUQueue.prototype, 'writeBuffer', (a) =>
      bytes(a[2], Number(a[3] ?? 0), a[4] as number | undefined),
    )
    tap(GPUQueue.prototype, 'writeTexture', (a) => bytes(a[1]))
  } else {
    const gl = WebGL2RenderingContext.prototype
    const fetch = gl.getBufferSubData
    gl.getBufferSubData = function (...a) {
      fetch.apply(this, a)
      fetched += bytes(a[2], a[3], a[4])
    }
    tap(gl, 'bufferData', (a) => bytes(a[1], Number(a[3] ?? 0), a[4] as number | undefined))
    tap(gl, 'bufferSubData', (a) => bytes(a[2], Number(a[3] ?? 0), a[4] as number | undefined))
    tap(gl, 'texSubImage2D', (a) =>
      a[6] === gl.RGBA_INTEGER && a[7] === gl.UNSIGNED_INT
        ? ArrayBuffer.isView(a[8])
          ? 16 * Number(a[4]) * Number(a[5])
          : 0
        : bytes(a[8], Number(a[9] ?? 0)),
    )
    tap(gl, 'texSubImage3D', (a) => bytes(a[10], Number(a[11] ?? 0)))
  }
  return { totals: cumulative, readback: () => fetched }
}

export async function instrument(api: Meta['api'], canvas: HTMLCanvasElement, emit: Emit) {
  const { totals, readback } = transfers(api)
  let previous = 0,
    fetched = 0
  const recordTransfers = () => {
    const total = Object.values(totals).reduce((a, b) => a + b, 0)
    if (total > previous) emit('upload', { bytes: total - previous })
    previous = total
    const bytes = readback()
    if (bytes > fetched) emit('readback', { bytes: bytes - fetched, format: 'native' })
    fetched = bytes
  }
  const clocks = new Map<number, ClockRow>()
  const onTiming = (timing: TimingObservation) => {
    const row = clocks.get(timing.frame)
    if (!row) return
    if (row.timing) row.duplicate = true
    row.resolved = now()
    row.timing = timing
  }
  const device =
    api === 'webgpu'
      ? await createWebGPUDevice({ canvas, onTiming })
      : await createWebGL2Device({ canvas, onTiming })
  let renderer: string
  if (device.language === 'wgsl') {
    const info = device.gpu.adapterInfo
    renderer = [info.vendor, info.architecture, info.device, info.description].join(' ')
  } else {
    const gl = device.gpu,
      ext = gl.getExtension('WEBGL_debug_renderer_info')
    renderer = String(gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER))
  }
  const ids = new WeakMap<object, string>()
  let alloc = 0
  function acquired<T extends object>(r: T, bytes: number, label: string) {
    const id = 'device' + ++alloc
    ids.set(r, id)
    emit('alloc', { id, bytes, label })
    return r
  }
  const tex = device.createTexture.bind(device),
    buf = device.createBuffer.bind(device),
    release = device.release.bind(device)
  device.createTexture = (d) => {
    const r = tex(d)
    return acquired(r, r.bytes, d.label)
  }
  device.createBuffer = (d) => acquired(buf(d), d.bytes, d.label)
  device.release = (r) => {
    release(r)
    const id = ids.get(r)
    if (id) {
      emit('free', { id })
      ids.delete(r)
    }
  }
  const begin = device.begin.bind(device)
  let active: ClockRow | undefined,
    native: Encoder | undefined,
    expected = 0,
    ended = 0,
    before = 0
  const completion: Promise<void>[] = []
  device.begin = (logical) => {
    if (!active) return begin(logical)
    const row = active
    row.logical.push(logical)
    if (!native) {
      before = device.language === 'wgsl' ? device.statistics.submissions : 0
      row.key = logical
      clocks.set(logical, row)
      native = begin(logical)
    }
    const enc = native
    return {
      raster: (w) => enc.raster(w),
      compute: (w) => enc.compute(w),
      copyTexture: (...a) => enc.copyTexture(...a),
      copyBuffer: (...a) => enc.copyBuffer(...a),
      read: (...a) => enc.read(...a),
      present: (...a) => {
        row.presents++
        enc.present(...a)
      },
      submit() {
        if (++ended !== expected) return
        row.encoded = now()
        enc.submit()
        row.submitted = performance.mark('cinS' + row.seq).startTime
        row.flushes = device.language === 'wgsl' ? device.statistics.submissions - before : 1
        const waiting =
          device.language === 'wgsl' ? device.gpu.queue.onSubmittedWorkDone() : device.idle()
        completion.push(
          waiting.then(() => {
            row.completed = now()
          }),
        )
      },
    }
  }
  return {
    device,
    renderer,
    totals,
    recordTransfers,
    start(seq: number, frame: number, requested: number, views: number) {
      if (active) throw Error('overlapping display groups')
      expected = views
      ended = 0
      native = undefined
      active = {
        seq,
        frame,
        key: -1,
        requested,
        logical: [],
        presents: 0,
        encoded: -1,
        submitted: -1,
        flushes: 0,
      }
    },
    finish() {
      if (
        !active ||
        active.logical.length !== expected ||
        active.presents !== expected ||
        ended !== expected
      )
        throw Error('unexpected view or present count ' + JSON.stringify(active))
      const result = active
      active = undefined
      native = undefined
      recordTransfers()
      return result
    },
    async drain() {
      await Promise.all(completion)
      await device.idle()
      device.timing()
      const deadline = now() + 2000
      while (now() < deadline && [...clocks.values()].some((r) => r.timing === undefined)) {
        await new Promise((resolve) => setTimeout(resolve, 10))
        device.timing()
      }
      recordTransfers()
    },
  }
}
