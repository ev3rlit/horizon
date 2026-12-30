// Installed only in the benchmark page. Production has no per-frame fence or readback.
import * as tracing from '@everlight/rendering/tracing'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { scanPlayback } from '../../../../examples/rendering/spatial-scan/offline.ts'
import {
  scanLivePolicy,
  scanTracePolicy,
} from '../../../../examples/rendering/spatial-scan/trace-policy.ts'
import { amberPrint } from '../../../../examples/rendering/spatial-scan/print-look.ts'

const now = () => performance.now()
function check(value, reason) {
  if (!value) throw Error(reason)
}
const digest = async (data) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')

// Keep the original shaders, passes and queue submissions. Read only timestamps after completion.
function clockGPU(device) {
  if (!device.features.has('timestamp-query')) return
  const queries = device.createQuerySet({ type: 'timestamp', count: 128 })
  const buffer = (usage) => device.createBuffer({ size: 1024, usage })
  const values = buffer(GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC)
  const output = buffer(GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST)
  const create = device.createCommandEncoder.bind(device)
  let names = []
  device.createCommandEncoder = (options) => {
    const encoder = create(options)
    if (options?.label !== 'trace.native') return encoder
    names = []
    for (const key of ['beginComputePass', 'beginRenderPass']) {
      const original = encoder[key].bind(encoder)
      encoder[key] = (desc) => {
        // On tile GPUs adjacent render passes can share an encoder. Query only the two
        // independent visibility passes and reject overlaps in the accompanying report.
        if (!['trace.transport', 'trace.guides'].includes(desc?.label)) return original(desc)
        const j = 2 * names.length
        names.push(desc?.label || (key === 'beginComputePass' ? 'compute' : 'display'))
        return original({
          ...desc,
          timestampWrites: {
            querySet: queries,
            beginningOfPassWriteIndex: j,
            endOfPassWriteIndex: j + 1,
          },
        })
      }
    }
    const finish = encoder.finish.bind(encoder)
    encoder.finish = (options) => {
      encoder.resolveQuerySet(queries, 0, 2 * names.length, values, 0)
      encoder.copyBufferToBuffer(values, 0, output, 0, 16 * names.length)
      return finish(options)
    }
    return encoder
  }
  return {
    async read() {
      await output.mapAsync(GPUMapMode.READ)
      const stamps = new BigUint64Array(output.getMappedRange())
      const result = {}
      let valid = names.length === 2
      names.forEach((name, i) => {
        const elapsed = Number(stamps[2 * i + 1] - stamps[2 * i]) / 1e6
        valid &&= elapsed > 0 && (i === 0 || stamps[2 * i] >= stamps[2 * i - 1])
        result[name] = (result[name] ?? 0) + elapsed
      })
      output.unmap()
      return { ...result, valid }
    },
    dispose() {
      queries.destroy()
      values.destroy()
      output.destroy()
    },
  }
}

// Diagnostic variant only, with no DI/GI reservoirs. Slots 4..7 otherwise count reservoir events.
// Reduce private counts once per invocation. Never include this variant in timing comparisons.
function countVisits(device) {
  const create = device.createShaderModule.bind(device)
  device.createShaderModule = (args) => {
    let code = args.code
    if (code.includes('var<workgroup> groupCount:')) {
      for (const [from, to] of [
        ['var<private> fault:f32;', 'var<private> visits:vec4u; var<private> fault:f32;'],
        ['var low:vec4f=sceneAt(node);', 'visits.x++; var low:vec4f=sceneAt(node);'],
        ['var low:vec4f=meshAt(node);', 'visits.y++; var low:vec4f=meshAt(node);'],
        ['var t:vec3f=triangleHit(', 'visits.z++; var t:vec3f=triangleHit('],
        ['hit=meshHit(ray,row,', 'visits.w++; hit=meshHit(ray,row,'],
        [
          'result[base+3u]=rgba.d;',
          'result[base+3u]=rgba.d; for(var n=0u;n<4u;n++){atomicAdd(&groupCount[4u+n],visits[n]);}',
        ],
      ]) {
        check(code.includes(from), 'No visit counter site ' + from)
        code = code.replace(from, to)
      }
    }
    return create({ ...args, code })
  }
}

// One observation per fresh bitmap after queue completion and a browser rendering opportunity.
// A headless browser cannot time an external monitor's scanout.
const observe = () =>
  new Promise((resolve) =>
    requestAnimationFrame(() => {
      const pair = new MessageChannel()
      pair.port1.onmessage = () => {
        pair.port1.close()
        pair.port2.close()
        resolve(now())
      }
      pair.port2.postMessage(0)
    }),
  )

globalThis.measure = async ({ api, index, size, count, motion, begin, variant, deadlineMs }) => {
  const start = now(),
    [width, height] = size
  const screen = document.querySelector('canvas')
  screen.width = width
  screen.height = height
  const display = screen.getContext('2d')
  const surface = new OffscreenCanvas(width, height)
  const web = api === 'webgpu'
  const hardware = await (web ? createWebGPUDevice() : createWebGL2Device({ canvas: surface }))
  let lost, device, timer
  hardware.lost.then((reason) => {
    lost = reason
  })
  const frames = []
  const scene = scanPlayback()
  const view = tracing.view('native.live.observation')
  const look = index === 0 ? { exposure: 1 / 128 } : { exposure: 1 / 2048, print: amberPrint }
  const measure = variant === 'visits'
  const features = {
    hybrid: variant === 'hybrid',
    direct: variant === 'direct',
    indirect: variant === 'indirect',
    stabilize: variant === 'resolve',
  }
  const documentPolicy = scanLivePolicy(scanTracePolicy(), features)
  const policy = tracing.readPolicy(documentPolicy)
  check(
    policy.spp === 1 &&
      policy.maxBounces === 3 &&
      policy.frames === 8 &&
      policy.iterations === 3 &&
      policy.seed === 1306,
    'Changed policy',
  )
  try {
    const gpu = hardware.gpu
    if (web && measure) countVisits(gpu)
    if (web && !measure && count <= 16) timer = clockGPU(gpu)
    device = tracing.session(gpu)
    check(device.api === api, 'Unexpected API')
    let previous,
      image,
      source,
      viewKey,
      first,
      peak = 0
    for (let i = -1; i < count; i++) {
      // Reserve time for a whole frame and final verification inside the 90 s watchdog.
      if (i >= 1 && now() - start + Math.max(4000, 2 * peak) > deadlineMs) break
      const at = now()
      const frame = scene(index === 0 ? 0 : 1, {
        detail: index === 2,
        ...(!motion && { travel: 0 }),
        ...(i < 0 ? { time: 7.68 } : { frame: i + begin }),
      })
      tracing.verifyGrid(size, ...frame.size, 'sensor')
      const plan = tracing.prepare(frame, documentPolicy, { device })
      const submit = now()
      const result = await tracing.present(plan, { view, canvas: surface, look, counters: measure })
      const queued = now()
      await hardware.idle()
      const drained = now()
      const bitmap = surface.transferToImageBitmap()
      tracing.verifyGrid(size, bitmap.width, bitmap.height, 'bitmap')
      display.drawImage(bitmap, 0, 0)
      bitmap.close()
      const drawn = now()
      const done = await observe()
      const { stats } = result
      check(!lost && (web || (!gpu.isContextLost() && gpu.getError() === gpu.NO_ERROR)), 'Device lost')
      check(
        result.api === api &&
          result.paths === width * height &&
          result.spp === 1 &&
          result.viewKey !== viewKey,
        'Unexpected resample',
      )
      check(stats.readbackBytes === (measure ? 64 : 0), 'Film readback in live renderer')
      check(stats.historyFrames === (i < 0 ? 1 : Math.min(i + 1, 8)), 'History discontinuity at ' + i)
      check(!source || source === result.sourceKey, 'Source changed')
      source = result.sourceKey
      viewKey = result.viewKey
      tracing.verifyGrid(size, result.width, result.height, 'present')
      tracing.verifyGrid(size, screen.width, screen.height, 'canvas')
      const item = {
        frame: i < 0 ? null : i + begin,
        viewKey,
        host: submit - at,
        queued: queued - submit,
        drain: drained - queued,
        copy: drawn - drained,
        observe: done - drawn,
        latency: done - submit,
        interval: done - (previous ?? start),
        gpu: await timer?.read(),
        stats,
        paths: result.paths,
      }
      if (i < 0) first = item
      else {
        frames.push(item)
        peak = Math.max(peak, item.interval)
      }
      previous = done
    }
    const pixels = display.getImageData(0, 0, width, height).data
    let lo = 255,
      hi = 0
    for (let i = 0; i < pixels.length; i += 4) {
      lo = Math.min(lo, pixels[i])
      hi = Math.max(hi, pixels[i])
      check(pixels[i + 3] === 255, 'Unexpected alpha')
    }
    check(hi - lo > 8, 'Blank display')
    image = { sha256: await digest(pixels), lo, hi, bytes: pixels.length }
    return {
      policy,
      source,
      first,
      frames,
      image,
      complete: frames.length === count,
      elapsedMs: now() - start,
      timer: !!timer,
      adapter: web ? gpu.adapterInfo?.vendor : gpu.getParameter(gpu.RENDERER),
    }
  } finally {
    timer?.dispose()
    await device?.dispose()
    hardware.dispose()
  }
}
