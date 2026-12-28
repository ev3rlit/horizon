import type { WebGPURenderer } from 'three/webgpu'

// Instrument only the sample's context in the opt-in editor measurement session.
// Count bytes submitted by buffer writes, excluding texture copies, allocation and GPU-local copies.
type Source = { byteLength: number; BYTES_PER_ELEMENT?: number }
type Sample = {
  frame: number
  tick: number
  intervalMs?: number
  bufferBytes: number
  renderSubmitMs: number
  gpuMs?: number
  missing?: string
}
export type Trace = {
  camera?: { x: number; z: number; yaw: number; focus: string }
  frames: Sample[]
  simulation: { tick: number; ms: number }[]
  released: boolean
  query: string
  stops: number
}
export function bufferBytes(data: Source | number | null, start = 0, count?: number, gl = false) {
  if (!data || typeof data === 'number') return 0
  const size = data.BYTES_PER_ELEMENT ?? 1
  return count === undefined || (gl && count === 0) ? data.byteLength - size * start : size * count
}
export function measure(renderer: WebGPURenderer, trace: Trace) {
  const backend = renderer.backend as unknown as {
    isWebGPUBackend?: boolean
    device?: { queue: object }
    gl?: WebGL2RenderingContext
    trackTimestamp?: boolean
    timestampQueryPool?: { render?: { frames: number[] } }
  }
  const gpu = backend.isWebGPUBackend,
    gl = gpu ? undefined : backend.gl
  const ext = gl?.getExtension('EXT_disjoint_timer_query_webgl2')
  const revert: (() => void)[] = []
  let bytes = 0,
    frame = 0,
    last: number | undefined,
    previous: number | undefined
  function count(target: object, key: string, dataIndex: number) {
    const fn = Reflect.get(target, key)
    const own = Object.getOwnPropertyDescriptor(target, key)
    const wrapper = function (this: unknown, ...args: unknown[]) {
      const value = Reflect.apply(fn, this, args)
      bytes += bufferBytes(args[dataIndex] as Source, args[3] as number, args[4] as number, !!gl)
      return value
    }
    Object.defineProperty(target, key, { configurable: true, value: wrapper })
    revert.push(() => {
      if (own) Object.defineProperty(target, key, own)
      else Reflect.deleteProperty(target, key)
    })
  }
  if (gpu && backend.device) count(backend.device.queue, 'writeBuffer', 2)
  if (gl) {
    count(gl, 'bufferData', 1)
    count(gl, 'bufferSubData', 2)
  }
  trace.query = gpu
    ? backend.trackTimestamp
      ? 'timestamp-query'
      : 'unsupported'
    : ext
      ? 'EXT_disjoint_timer_query_webgl2'
      : 'unsupported'
  let query: WebGLQuery | null = null,
    pending: Sample | undefined,
    resolving = false,
    lastId = -1
  function record(row: Sample, ms?: number) {
    if (ms === undefined || !Number.isFinite(ms) || ms <= 0) row.missing = 'invalid'
    else if (previous === ms) row.missing = 'duplicate'
    else row.gpuMs = ms
    previous = ms
  }
  function poll() {
    if (!gl || !query || !ext || !pending) return
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) pending.missing = 'disjoint'
    else if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE))
      record(pending, Number(gl.getQueryParameter(query, gl.QUERY_RESULT)) / 1e6)
    else if (frame - pending.frame < 120) return
    else pending.missing = 'unavailable'
    gl.deleteQuery(query)
    query = null
    pending = undefined
  }
  return {
    draw(now: number, tick: number, render: () => void) {
      poll()
      const row: Sample = {
        frame: ++frame,
        tick,
        intervalMs: last === undefined ? undefined : now - last,
        bufferBytes: 0,
        renderSubmitMs: 0,
      }
      last = now
      const sample = frame % 15 === 1
      if (gl && ext && sample && !query) {
        query = gl.createQuery()
        if (query) {
          gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
          pending = row
        }
      }
      const start = performance.now()
      try {
        render()
      } finally {
        row.renderSubmitMs = performance.now() - start
        if (gl && query && pending === row) gl.endQuery(ext.TIME_ELAPSED_EXT)
      }
      row.bufferBytes = bytes
      bytes = 0
      if (gpu && backend.trackTimestamp && sample && !resolving) {
        resolving = true
        void renderer
          .resolveTimestampsAsync()
          .then(
            (ms) => {
              const id = backend.timestampQueryPool?.render?.frames?.at(-1)
              if (id === undefined || id <= lastId) row.missing = 'stale'
              else {
                lastId = id
                record(row, ms)
              }
            },
            () => {
              row.missing = 'readback'
            },
          )
          .finally(() => {
            resolving = false
          })
      }
      trace.frames.push(row)
      if (trace.frames.length > 10000) trace.frames.shift()
    },
    dispose() {
      if (query && gl) gl.deleteQuery(query)
      if (pending) pending.missing = 'closed'
      for (const stop of revert) stop()
      trace.released = true
    },
  }
}
