import { EngineFault, binaryCounts, issue, observation, type Result } from '../engine'
import type { Device, DeviceBuffer, DevicePipeline } from './types'
import type { LinkedProgram } from '../shader/types'

// A partial contains two 16-bit counts. Each workgroup contributes at most 256 to either half.
const code = `@group(0) @binding(0) var<storage,read> words: array<u32>;
@group(0) @binding(1) var<storage,read_write> partials: array<u32>;
var<workgroup> totals: array<u32,256>;
@compute @workgroup_size(256)
fn count(@builtin(global_invocation_id) pos:vec3u, @builtin(local_invocation_index) i:u32,
         @builtin(workgroup_id) group:vec3u) {
  var addend=0u;
  if(pos.x<arrayLength(&words)) {
    let x=words[pos.x];
    if(x<2u) { addend=1u+(x<<16u); }
  }
  totals[i]=addend;
  workgroupBarrier();
  for(var d=128u;d>0u;d=d/2u){
    if(i<d){totals[i]+=totals[i+d];}
    workgroupBarrier();
  }
  if(i==0u){partials[group.x]=totals[0];}
}`
const label = 'spatial.binary.v1'
const program: LinkedProgram = {
  key: label,
  label,
  modules: [label],
  stages: ['compute'],
  bindings: [
    { kind: 'buffer', name: 'words', read: 0, words: 1 },
    { kind: 'storageBuffer', name: 'partials', write: 0 },
  ],
  wgsl: {
    entries: { compute: 'count' },
    source: { code, lines: code.split('\n').map((_, i) => ({ origin: label, line: i + 1 })) },
  },
}

export type CounterAccess = {
  grant: observation.Grant
  field: string
  revision: number
  at: number
  /** Recheck after each asynchronous boundary if the request needs the latest revision. */
  latest?: () => number
  signal?: AbortSignal
}
export type CountOptions = {
  /** CPU by default. Prefer requests explicit GPU use when available and allows one CPU retry on loss. */
  mode?: 'cpu' | 'prefer' | 'gpu'
  /** Also exercise readback on a device that cannot execute the compute pipeline. */
  resident?: boolean
  /** Called after submission, before the readback permission check. */
  submitted?: () => void | Promise<void>
}

function stop(code: string): never {
  throw new EngineFault(
    issue('analysis.' + code, {
      path: ['binary'],
      kind: code === 'cancelled' ? 'cancelled' : 'rejection',
    }),
  )
}

function unwrap<T>(result: Result<T>) {
  if (!result.ok) stop(result.error.code.replace(/^cine\./, ''))
  return result.value
}

function merge(words: Uint32Array, n: number) {
  if (words.length !== Math.ceil(n / 256)) stop('corrupt')
  let count = 0,
    ones = 0
  for (let i = 0; i < words.length; i++) {
    const size = words[i] & 65535
    const hits = words[i] >>> 16
    if (hits > size || size > Math.min(256, n - i * 256)) stop('corrupt')
    count += size
    ones += hits
  }
  return { count, bins: [count - ones, ones] as const }
}

/** Prepare a device-local two-bin histogram. Never sends a GPU request unless explicitly selected. */
export function spatialCounter(device: Device, byteLimit = 128 * 1024 * 1024) {
  const pool = observation.pagePool('spatial.' + device.language, byteLimit)
  const gpu = device.language === 'wgsl'
  let pipeline: DevicePipeline | undefined
  let frame = 0,
    id = 0,
    retries = 0,
    publications = 0,
    reads = 0,
    earlyRelease = 0
  let closed = false,
    lost = false,
    busy = false
  void device.lost.then(() => {
    lost = true
    pool.lose()
  })

  /** Copy a binary plane once, reusing its pinned buffer for any number of reads until release. */
  async function stage(data: Uint32Array, access: CounterAccess, options: CountOptions = {}) {
    const { grant, field, at, revision, latest, signal } = access
    const { mode = 'cpu', resident = false, submitted } = options
    const started = performance.now()
    if (!(data instanceof Uint32Array)) stop('binary')
    if (!['cpu', 'gpu', 'prefer'].includes(mode)) stop('unsupported')
    if (mode === 'gpu' && !gpu) stop('unsupported')
    const accelerated = mode !== 'cpu' && gpu
    const upload = accelerated || resident
    const bytes = data.byteLength,
      n = data.length,
      blocks = Math.ceil(n / 256)
    if (!n || blocks > 65535) stop('range')
    const resultBytes = accelerated ? blocks * 4 : 0
    const readBytes = accelerated ? resultBytes : resident ? bytes : 0
    const staging = gpu && readBytes ? Math.max(256, 2 ** Math.ceil(Math.log2(readBytes))) : readBytes
    const page = String(++id)
    let released = false,
      reading = false
    const check = () => {
      if (signal?.aborted) stop('cancelled')
      if (
        closed ||
        released ||
        !observation.authorized(grant) ||
        !grant.fields.includes(field) ||
        !Number.isSafeInteger(at) ||
        at < grant.span[0] ||
        at >= grant.span[1]
      )
        stop('authority')
      if (!Number.isSafeInteger(revision) || revision < 0 || (latest && latest() !== revision))
        stop('revisionConflict')
    }
    check()
    const content = [grant.scope, grant.generation, field, revision, at, page].join('/')
    const lease = unwrap(
      pool.reserve(
        {
          grantClass: grant.id,
          artifactDigest: content,
          page,
          output: field,
          quality: 'binary-u32',
          bytes: upload ? bytes + resultBytes : bytes,
          staging,
          metadata: upload ? bytes : 0,
        },
        grant,
      ),
    )
    let input: DeviceBuffer | undefined, output: DeviceBuffer | undefined
    let copy: Uint32Array
    function free() {
      if (reading) earlyRelease++
      copy = new Uint32Array(0)
      if (input) device.release(input)
      if (output) device.release(output)
      pool.release(lease)
    }
    function release() {
      if (released) return
      released = true
      if (!reading) free()
    }
    try {
      copy = new Uint32Array(data)
      for (let i = 0; i < n; i++) if (copy[i] > 2) stop('binary')
      const copied = performance.now()
      if (upload) {
        if (accelerated && !pipeline) pipeline = await device.createPipeline({ program, targets: [] })
        check()
        input = device.createBuffer({ bytes, label, words: 1, usage: [gpu ? 'storage' : 'vertex'] })
        if (accelerated)
          output = device.createBuffer({
            bytes: resultBytes,
            label: 'spatial.partials',
            words: 1,
            usage: ['storage'],
          })
      }
      const allocated = performance.now()
      const { ticket } = unwrap(pool.begin(lease, bytes + resultBytes))
      try {
        if (input) {
          device.writeBuffer(input, 0, copy)
          await device.idle()
        }
      } finally {
        const ready = pool.ready(ticket, content)
        check()
        unwrap(ready)
      }
      unwrap(pool.publish([lease]))
      const prepared = performance.now()
      const prepare = {
        copyMs: copied - started,
        allocateMs: allocated - copied,
        uploadMs: prepared - allocated,
        prepareMs: prepared - started,
        copyBytes: bytes,
        uploadBytes: upload ? bytes : 0,
        residentBytes: upload ? bytes + resultBytes : 0,
        stagingBytes: staging,
      }
      /** Return complete, checked integer counts after the completion fence and a fresh access check. */
      async function read() {
        check()
        if (reading || busy) stop('busy')
        const start = performance.now()
        const fence = unwrap(pool.submit([lease]))
        reading = busy = true
        let backend: 'webgpu' | 'cpu' | 'cpu-readback' | 'cpu-retry' = 'cpu'
        let submitMs = 0,
          waitMs = 0,
          readMs = 0,
          gpuMs: number | null = null,
          readbackBytes = 0,
          deviceFrame = 0
        let result: ReturnType<typeof binaryCounts>
        try {
          try {
            let values = copy as Uint32Array
            if (input) {
              if (accelerated) {
                const before = performance.now()
                deviceFrame = ++frame
                const pass = device.begin(deviceFrame)
                pass.compute({
                  label,
                  pipeline: pipeline!,
                  bindings: [
                    { kind: 'buffer', buffer: input },
                    { kind: 'buffer', buffer: output! },
                  ],
                  workgroups: [blocks, 1, 1],
                })
                pass.submit()
                const sent = performance.now()
                submitMs = sent - before
                if (submitted) await submitted()
                await device.idle()
                waitMs = performance.now() - sent
                const timing = device.timing()
                if (timing?.frame === deviceFrame) gpuMs = timing.gpu
              }
              check()
              const before = performance.now()
              const pass = device.begin(++frame)
              const pending = pass.read(output ?? input)
              reads++
              pass.submit()
              const pixels = await pending
              await device.idle()
              check()
              if (!(pixels.data instanceof Uint32Array) || pixels.data.byteLength !== readBytes)
                stop('corrupt')
              values = pixels.data
              readbackBytes = readBytes
              readMs = performance.now() - before
              backend = accelerated ? 'webgpu' : 'cpu-readback'
            }
            result = accelerated ? merge(values, n) : binaryCounts(values)
          } catch (error) {
            check()
            if (
              mode !== 'prefer' ||
              !(error instanceof EngineFault && error.data.code === 'render.deviceLost')
            )
              throw error
            retries++
            result = binaryCounts(copy)
            backend = 'cpu-retry'
          }
        } finally {
          try {
            if (input && !lost && readbackBytes === 0) await device.idle()
          } finally {
            pool.complete(fence)
            busy = reading = false
            if (released) free()
          }
        }
        check()
        const end = performance.now()
        publications++
        return {
          ...result,
          backend,
          readbackBytes,
          submitMs,
          waitMs,
          readMs,
          gpuMs,
          deviceFrame,
          computeMs: end - start - submitMs - waitMs - readMs,
          elapsedMs: end - start,
        }
      }
      return { prepare, read, release }
    } catch (error) {
      release()
      throw error
    }
  }
  return {
    stage,
    stats: () => ({ ...pool.stats(), retries, publications, reads, earlyRelease }),
    dispose() {
      if (busy || pool.stats().used) stop('busy')
      if (pipeline) device.release(pipeline)
      closed = true
    },
  }
}
