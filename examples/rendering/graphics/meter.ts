import { fence, ordered, type Batch } from './fences'
import { timedSubmit } from './webgl'
import type { Device, FrameTiming } from '@everlight/rendering/device'
import type { WebGPUDevice } from '@everlight/rendering/webgpu'
import type { WebGL2Device } from '@everlight/rendering/webgl2'

export type Hardware = WebGPUDevice | WebGL2Device
type Missing =
  'unsupported' | 'saturated' | 'expired' | 'identity' | 'multiple' | 'incomplete' | 'range' | 'disjoint'
export type Reading = { gpu: number | null; missing: Missing | null; rawQueryMs?: number }
const missing = (reason: Missing): Reading => ({ gpu: null, missing: reason })

export function validateTime(value: number | null, elapsed: number): Reading {
  if (value === null || !Number.isFinite(value) || value <= 0) return missing('incomplete')
  if (!Number.isFinite(elapsed) || elapsed < 0 || value > elapsed + 0.35) return missing('range')
  return { gpu: value, missing: null }
}

/** idle() on WebGPU waits for the map of every in-flight timestamp buffer. The device
 * computes the interval union and rejects reversed/missing timestamps. Repeated calls to
 * timing() are not separate samples. Never carry over the preceding frame. */
export function webgpuTime(
  sent: readonly number[],
  current: FrameTiming | null,
  previous: FrameTiming | null,
  wall: number,
  rejected: boolean,
  supported: boolean,
) {
  if (!supported) return missing('unsupported')
  if (sent.length !== 1) return missing(sent.length ? 'multiple' : 'identity')
  if (rejected) return missing('incomplete')
  if (!current || current === previous) return missing('expired')
  if (current.frame !== sent[0]) return missing('identity')
  return validateTime(current.gpu, wall)
}

type Extension = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number; QUERY_COUNTER_BITS_EXT: number }

/** One GL query around a complete frame. The backend must have timing:false. This also
 * covers flushes that occur before submit when a texture is overwritten between passes. */
export function elapsedQuery(gl: WebGL2RenderingContext) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as Extension | null
  const supported = ext && Number(gl.getQuery(ext.TIME_ELAPSED_EXT, ext.QUERY_COUNTER_BITS_EXT)) > 0
  let active: WebGLQuery | null = null
  let ended = false
  function dispose() {
    if (active) {
      if (!ended) gl.endQuery(ext!.TIME_ELAPSED_EXT)
      gl.deleteQuery(active)
      active = null
    }
  }
  return {
    supported: !!supported,
    start() {
      if (active) throw Error('Pending GL time')
      if (!supported) return
      // No other frame or engine query may be live on this device.
      gl.getParameter(ext!.GPU_DISJOINT_EXT)
      active = gl.createQuery()
      ended = false
      if (active) gl.beginQuery(ext!.TIME_ELAPSED_EXT, active)
    },
    stop() {
      if (!active || ended) return
      gl.endQuery(ext!.TIME_ELAPSED_EXT)
      ended = true
    },
    async read(sent: readonly number[], wall: number): Promise<Reading> {
      if (!supported) return missing('unsupported')
      if (!active) return missing('saturated')
      try {
        if (!ended) throw Error('Unclosed GL query')
        if (sent.length !== 1) return missing(sent.length ? 'multiple' : 'identity')
        // Yield to the browser to publish results, with no extra render. A missing
        // measurement is distinct from an idle fence timing out on the host.
        const until = performance.now() + 250
        while (!gl.getQueryParameter(active, gl.QUERY_RESULT_AVAILABLE)) {
          if (gl.getParameter(ext!.GPU_DISJOINT_EXT)) return missing('disjoint')
          if (performance.now() >= until) return missing('expired')
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
        }
        if (gl.getParameter(ext!.GPU_DISJOINT_EXT)) return missing('disjoint')
        const ns = gl.getQueryParameter(active, gl.QUERY_RESULT)
        return { ...validateTime(ns / 1e6, wall), rawQueryMs: ns / 1e6 }
      } finally {
        dispose()
      }
    },
    dispose,
  }
}

/** Wrap a single view on an otherwise idle device. Captures and inspection run after
 * finish and cannot contribute to submit, idle or GPU time. */
export function meter(device: Hardware, beforeFlush = false, batchSize = 0) {
  if (
    batchSize &&
    (device.language !== 'glsl' || beforeFlush || !Number.isSafeInteger(batchSize) || batchSize < 1)
  )
    throw Error('Invalid WebGL profiling schedule')
  const { begin, writeBuffer, writeTexture, idle } = device as Device
  const query = device.language === 'glsl' ? elapsedQuery(device.gpu) : null
  let previous: FrameTiming | null = null
  let submissions: number[] = []
  let rejected = 0
  let upload = 0
  let armed = false
  let capture = false
  let pending: Promise<Batch[]> | null = null
  let batches: Batch[] = []
  if (batchSize)
    device.idle = async () => {
      if (!pending) return idle.call(device)
      try {
        batches = await pending
      } finally {
        pending = null
      }
    }
  device.begin = (id) => {
    if (pending) throw Error('Pending GPU submission')
    const encoder = begin.call(device, id)
    if (!armed) return encoder
    if (batchSize) {
      if (!('stagesUploads' in encoder)) throw Error('Fenced profiling needs ordered uploads')
      encoder.stagesUploads = true
    }
    const submit = encoder.submit
    if (!capture && !submissions.length) query?.start()
    encoder.submit = () => {
      if (batchSize && device.language === 'glsl' && query) {
        pending = ordered(encoder, batchSize, query.stop, () => fence(device.gpu))
        void pending.catch(() => {})
        submissions.push(id)
        if (capture) armed = false
        return
      }
      try {
        if (beforeFlush && device.language === 'glsl' && query)
          timedSubmit(device.gpu, query.stop, () => submit.call(encoder))
        else submit.call(encoder)
        submissions.push(id)
      } finally {
        query?.stop()
      }
    }
    return encoder
  }
  device.writeBuffer = (to, offset, data) => {
    upload += data.byteLength
    writeBuffer.call(device, to, offset, data)
  }
  device.writeTexture = (to, rect, data) => {
    upload += data.byteLength
    writeTexture.call(device, to, rect, data)
  }
  const supported = query ? query.supported : device.capabilities.supports.includes('timestamps')
  return {
    supported,
    reset(readback = false) {
      if (pending) throw Error('Missing idle before measurement')
      capture = readback
      batches = []
      previous = device.timing()
      rejected = device.language === 'wgsl' ? device.statistics.rejectedTimings : 0
      submissions = []
      upload = 0
      armed = !capture || !!batchSize
    },
    async finish(wall: number) {
      armed = false
      const current = device.timing()
      const result = query
        ? await query.read(submissions, wall)
        : webgpuTime(
            submissions,
            current,
            previous,
            wall,
            device.language === 'wgsl' && device.statistics.rejectedTimings !== rejected,
            supported,
          )
      const passes = !query && result.gpu !== null ? current!.passes : []
      if (pending || (batchSize && !batches.length)) throw Error('Missing signalled fences')
      return { ...result, submissions, upload, passes, ...(batchSize && { batches }) }
    },
    close() {
      query?.dispose()
      if (batchSize) device.idle = idle
      device.begin = begin
      device.writeBuffer = writeBuffer
      device.writeTexture = writeTexture
    },
  }
}
