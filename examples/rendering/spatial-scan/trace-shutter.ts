/** Supplemental shutter probes. Each subexposure owns a separate production film. */
import * as cinematic from '@everlight/cinematic-production'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import { digest } from 'everlight-engine/cinematic/data'
import { scanFrame } from './offline'
import { printLook } from './print-look'
import { scanTracePolicy } from './trace-policy'

type Probe = {
  shot: 'structure' | 'desert' | 'detail'
  frame: number
  size: readonly [number, number]
  cut?: boolean
  spp?: number
  seed?: number
  signal?: AbortSignal
}
type Result = Awaited<ReturnType<typeof tracing.run>>
type Observation = Pick<Result, 'api' | 'viewKey' | 'sourceKey' | 'restored'> & {
  film: Pick<
    tracing.Film,
    | 'width'
    | 'height'
    | 'spp'
    | 'key'
    | 'emission'
    | 'direct'
    | 'indirect'
    | 'radiance'
    | 'instance'
    | 'depth'
    | 'counts'
    | 'paths'
  >
  stats: Pick<
    Result['stats'],
    'accepted' | 'historyLength' | 'submissions' | 'builds' | 'uploads' | 'triangles'
  >
}
type Producer = (time: number, index: number, spp: number) => Promise<Observation>
const hash = (v: ArrayBufferView) => digest(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))

/** Independent of the device. Check both linear sums before publishing a display image. */
export async function integrateShutter(
  api: tracing.Backend,
  { shot, frame, cut = false, size: [width, height], spp = 256, seed = 1306, signal }: Probe,
  produce: Producer,
) {
  const start = performance.now()
  const job: cinematic.OutputJob = {
    schema: 'cinematic.job.1',
    scene: 'spatial-scan',
    source: 'scanFrame',
    destination: 'memory',
    api,
    revision: 'gpu.1',
    view: shot,
    frameRange: [frame, frame + 1],
    width,
    height,
    samples: 4,
    cuts: cut ? [frame] : [],
    auxiliary: true,
  }
  if (!cinematic.checkJob(job).ok || frame >= 288 || !Number.isSafeInteger(spp) || spp < 1)
    throw RangeError('Invalid scan shutter job')
  const schedule = cinematic.shutter(frame, job.samples, job.cuts)
  const pixels = width * height
  const raw = new Float64Array(3 * pixels),
    restored = new Float64Array(raw.length),
    emission = new Float64Array(raw.length)
  const mean = [0, 0, 0]
  const stats = { accepted: 0, historyLength: 0, submissions: 0, builds: 0, uploads: 0, triangles: 0 }
  const shutters: (cinematic.Exposure & {
    index: number
    key: string
    viewKey: string
    paths: number
  })[] = []
  let sourceKey = '',
    viewKey = '',
    paths = 0,
    maxPassError = 0,
    hit = 0,
    cause: unknown

  async function observe(time: number, index: number, samples: number) {
    const result = await produce(time, index, samples)
    const { film, stats: usage } = result
    if (!sourceKey) sourceKey = result.sourceKey
    if (
      result.api !== api ||
      !sourceKey ||
      sourceKey !== result.sourceKey ||
      !result.viewKey ||
      !film.key ||
      shutters.some((s) => s.key === film.key || s.viewKey === result.viewKey) ||
      usage.accepted !== 0 ||
      usage.historyLength > 1
    )
      throw Error('Shutter identity or history mismatch')
    if (
      film.width !== width ||
      film.height !== height ||
      film.spp !== samples ||
      film.paths !== pixels * samples ||
      film.counts.length !== pixels ||
      film.counts.some((v) => v !== samples)
    )
      throw Error('Shutter sample count mismatch')
    stats.submissions += usage.submissions
    stats.builds += usage.builds
    stats.uploads += usage.uploads
    stats.triangles = Math.max(stats.triangles, usage.triangles)
    stats.historyLength = Math.max(stats.historyLength, usage.historyLength)
    return result
  }

  const output = await cinematic.render(job, frame, {
    signal,
    authorize: () => !signal?.aborted,
    async sample(time, index) {
      try {
        const sample = schedule[index]
        if (sample.time !== time || index !== shutters.length || sample.weight !== 1 / schedule.length)
          throw Error('Inconsistent exposure schedule')
        const { weight } = sample
        const { film, viewKey, restored: filtered } = await observe(time, index, spp)
        for (const pass of [film, filtered]) {
          if (
            [pass.direct, pass.indirect, pass.radiance, film.emission].some(
              (a) => a.length !== raw.length,
            )
          )
            throw Error('Incomplete shutter passes')
          const sum = pass === film ? raw : restored
          for (let i = 0; i < sum.length; i++) {
            const expected = film.emission[i] + pass.direct[i] + pass.indirect[i]
            const value = pass.radiance[i]
            if (!Number.isFinite(value) || value !== Math.fround(expected))
              throw Error('Invalid shutter radiance')
            maxPassError = Math.max(
              maxPassError,
              Math.abs(value - expected) / Math.max(1, Math.abs(expected)),
            )
            sum[i] += weight * value
          }
        }
        for (let i = 0; i < raw.length; i++) {
          emission[i] += weight * film.emission[i]
          mean[0] += weight * film.emission[i]
          mean[1] += weight * film.direct[i]
          mean[2] += weight * film.indirect[i]
        }
        paths += film.paths
        shutters.push({ ...sample, index, key: film.key, viewKey, paths: film.paths })
        return filtered.radiance
      } catch (e) {
        cause = e
        throw e
      }
    },
    display(linear) {
      if (linear.some((v, i) => v !== restored[i]) || shutters.reduce((n, s) => n + s.weight, 0) !== 1)
        throw Error('Inconsistent linear exposure')
      const image = { width, height, radiance: linear, emission }
      return shot === 'structure' ? offline.displayFilm(image, 1 / 128) : printLook(image, 1 / 2048)
    },
    async center(time) {
      try {
        // IDs and depth are discrete centre-ray guides. The one extra path never enters the exposure.
        if (time !== frame / 24) throw Error('Invalid centre time')
        const center = await observe(time, -1, 1)
        viewKey = center.viewKey
        const { depth, instance } = center.film
        hit = instance.reduce((n, id) => n + Number(id >= 0), 0)
        return { depth, ids: Uint32Array.from(instance) }
      } catch (e) {
        cause = e
        throw e
      }
    },
    audio(a, b) {
      if (a !== frame * 2000 || b !== a + 2000) throw Error('Invalid audio span')
      return new Int16Array(4000)
    },
  })
  if (!output.ok) throw cause ?? Error(output.error.code)
  const { rgb, linear, depth, ids, pcm } = output.value
  if (!linear || !depth || !ids || linear.some((v, i) => v !== Math.fround(restored[i])))
    throw Error('Missing or rounded shutter output')
  const digests = {
    raw: hash(raw),
    restored: hash(restored),
    linear: hash(linear),
    depth: hash(depth),
    ids: hash(ids),
    pcm: hash(pcm),
  }
  const report = {
    api,
    shot,
    frame,
    zone: cut ? 'cut' : 'open',
    spp,
    seed,
    width,
    height,
    sourceKey,
    viewKey,
    time: frame / 24,
    key: digest({ api, shot, frame, cut, spp, seed, width, height, sourceKey, viewKey, shutters }),
    shutters,
    paths,
    auxiliaryPaths: pixels,
    stats,
    hit,
    mean: mean.map((n) => n / raw.length),
    digests,
    maxPassError,
    rgb: digest(rgb),
    pcmBytes: pcm.byteLength,
    elapsed: performance.now() - start,
  }
  return { report, rgb, raw, restored }
}

export function traceShutter(device: tracing.Session, options: Probe) {
  const { shot, frame, size, seed = 1306, signal } = options
  return integrateShutter(device.api, options, async (time, index, spp) => {
    const observation = scanFrame(shot === 'structure' ? 0 : 1, {
      frame,
      time,
      size,
      shutter: Math.max(0, index),
      detail: shot === 'detail',
    })
    const plan = tracing.prepare(observation, scanTracePolicy(spp, seed), { device })
    const result = await tracing.run(plan, { signal })
    if (
      observation.time !== time ||
      observation.sourceKey !== result.sourceKey ||
      observation.viewKey !== result.viewKey ||
      result.film.key !== plan.key
    )
      throw Error('Unexpected GPU shutter observation')
    return result
  })
}
