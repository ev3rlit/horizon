/** Node-only stills and cinematic output for the same spatial-scan declarations.
 * node --import tsx examples/rendering/spatial-scan/offline-export.ts still all DIR --spp 16 --checkpoint
 * node --import tsx examples/rendering/spatial-scan/offline-export.ts sequence both DIR --resume --mux
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  combineFilms,
  deliver,
  displayFilm,
  prepareTrace,
  renderFilm,
  sampleCenter,
  traceVersion,
  type Film,
  type FixedFrame,
} from '@everlight/rendering/offline'
import { nativeSize } from '@everlight/rendering/tracing'
import { scanPolicy } from './sampling'
import { amberPrint } from './print-look'
import { checkReview, reviewReceipt } from './review'
import {
  nativeExecutor,
  diskFilmStore,
  publishFilm,
  verifyFilm,
} from '@everlight/rendering/offline/node'
import { render, shutter, type OutputJob } from '@everlight/cinematic-production'
import { capture, resume, verify, outputInputs, png } from '@everlight/cinematic-production/node'
import { digest } from 'everlight-engine/cinematic/data'

const views = {
  structure: { shot: 0, detail: false },
  desert: { shot: 1, detail: false },
  detail: { shot: 1, detail: true },
} as const
type View = keyof typeof views
type Observation = {
  time: number
  frame?: number
  shutter?: number
  size?: readonly [number, number]
  detail: boolean
  travel: number
  focusM?: number
}
type Source = (shot: 0 | 1, observation: Observation) => FixedFrame
export type ScanExport = {
  mode: 'still' | 'sequence'
  view: View
  destination: string
  size?: readonly [number, number]
  spp?: number
  seed?: number
  /** Physical 24 mm sensor height. In the absence of a focus distance use a pinhole. */
  focusM?: number
  /** Absolute start at 24 fps. A partial render preserves the original sample counter. */
  start?: number
  frames?: number
  cuts?: readonly number[]
  samples?: 1 | 4
  checkpoint?: boolean
  resume?: boolean
  mux?: boolean
  /** Select the Node-API lowering. Portable JavaScript remains the default. */
  native?: boolean
  /** Lossless PNG, PCM and linear digests only. Use the default for full raw layers. */
  review?: boolean
  /** Display exposure compensation in stops. No effect on transport. */
  ev?: number
  /** Write both an exposure proof and a warm-accent print from the same linear film. */
  proofEv?: number
  onFrame?: (n: number, film: Pick<Film, 'paths' | 'maxPassError'>) => void
  signal?: AbortSignal
}

/** The only injected fixture in tests is the frame source. Transport, film, files and
 * receipt verification all use the production path. */
export async function exportScan(request: ScanExport, source?: Source) {
  const backend = request.native ? nativeExecutor() : undefined
  try {
    return await runExport(request, source, backend)
  } finally {
    backend?.close()
  }
}
async function runExport(
  request: ScanExport,
  source?: Source,
  backend?: ReturnType<typeof nativeExecutor>,
) {
  const {
    mode,
    view,
    size,
    spp = 16,
    seed = 1306,
    samples = 1,
    start = 0,
    frames = 288 - start,
    signal,
  } = request
  const sequence = mode === 'sequence'
  const cuts = [...(request.cuts ?? [])]
  const end = start + frames
  if (
    !Object.hasOwn(views, view) ||
    (request.focusM !== undefined && !(Number.isFinite(request.focusM) && request.focusM > 0)) ||
    (request.proofEv !== undefined &&
      (!request.review || !Number.isFinite(request.proofEv) || Math.abs(request.proofEv) > 24)) ||
    (request.review && (!sequence || request.checkpoint)) ||
    !Number.isFinite(request.ev ?? 0) ||
    Math.abs(request.ev ?? 0) > 24 ||
    !['sequence', 'still'].includes(mode) ||
    !Number.isInteger(frames) ||
    frames < 1 ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    end > 288 ||
    cuts.some((n, i) => !Number.isSafeInteger(n) || n < 0 || n >= 288 || (i > 0 && n <= cuts[i - 1])) ||
    (samples !== 1 && samples !== 4) ||
    (!sequence &&
      (request.start !== undefined ||
        request.cuts !== undefined ||
        request.frames !== undefined ||
        samples !== 1 ||
        request.mux))
  )
    throw Error('Expected one still or 1–288 sequence frames with 1 or 4 shutter samples')
  const { shot, detail } = views[view]
  const destination = resolve(request.destination, mode, view)
  const policy = scanPolicy(spp, seed)
  const freeze = source ?? (await import('./offline')).scanFrame
  const exposure = 2 ** (request.ev ?? 0) / 128
  const observe = (time: number, frame?: number, shutter?: number) => {
    signal?.throwIfAborted()
    const current = freeze(shot, {
      time,
      frame,
      shutter,
      size,
      detail,
      travel: frame === undefined ? 0 : Math.sin((Math.PI * time) / 12),
      focusM: request.focusM,
    })
    if (current.time !== time) throw Error('The frame source changed the observation time')
    return current
  }
  const first = observe(
    sequence ? start / 24 : 7.68,
    sequence ? start : undefined,
    sequence ? 0 : undefined,
  )
  const [width, height] = first.size
  if (!source) nativeSize(width, height)
  let paths = 0
  let maxPassError = 0
  function checkSource(frozen: FixedFrame) {
    if (frozen.sourceKey !== first.sourceKey || frozen.size[0] !== width || frozen.size[1] !== height)
      throw Error('A source or resolution changed while the scan was in progress')
  }
  async function trace(frozen: FixedFrame, folder: string, shutter: number) {
    checkSource(frozen)
    const prefix = join(folder, 'prefix', String(shutter))
    const reopen = !!request.resume && (!sequence || existsSync(join(prefix, 'checkpoint.json')))
    const checkpoint = request.checkpoint || reopen ? diskFilmStore(prefix) : undefined
    const common = { signal, checkpoint, resume: reopen }
    let film: Film
    if (backend) {
      const plan = backend.prepare(frozen, policy)
      try {
        film = (await plan.accumulate(common)).film
      } finally {
        plan.release()
      }
    } else {
      const plan = prepareTrace(frozen, policy)
      film = await renderFilm(plan.integrator, { ...common, width, height, key: plan.key, shutter, spp })
    }
    paths += film.paths
    maxPassError = Math.max(maxPassError, film.maxPassError)
    return film
  }
  if (!sequence) {
    const film = await trace(first, destination, 0)
    const { rgb, deliveryKey } = deliver(film, exposure)
    const published = publishFilm(destination, film, {
      delivery: deliveryKey,
      rgb,
      png: png(rgb, width, height),
      signal,
    })
    return {
      mode,
      view,
      width,
      height,
      spp,
      paths,
      maxPassError,
      manifest: join(destination, 'result.json'),
      image: join(destination, published.preview!),
      written: 1,
      reused: 0,
    }
  }

  const firstNative = backend?.prepare(first, policy)
  const backendId = firstNative?.report.build ?? traceVersion
  firstNative?.release()
  const inputs = outputInputs({
    source: first.sourceKey,
    edit: null,
    assets: first.sourceKey,
    plan: {
      view: first.viewKey,
      frames,
      ...(start ? { start } : {}),
      ...(cuts.length ? { cuts } : {}),
      samples,
      spp,
      seed,
      exposure,
      policy,
      ...(request.proofEv !== undefined && { proofEv: request.proofEv, look: amberPrint }),
      trajectory: 'sine.12s@1',
      audio: 'silent',
    },
    renderer: [backendId, process.version, process.versions.v8, process.arch, process.platform],
  })
  const job: OutputJob = {
    schema: 'cinematic.job.1',
    destination,
    scene: view,
    source: first.sourceKey,
    view,
    api: 'cpu',
    revision: 'offline.1',
    inputs,
    frameRange: [start, end],
    width,
    height,
    samples,
    cuts,
    auxiliary: !request.review,
    mux: !!request.mux,
  }
  const reviewKey = digest(inputs)
  const authorize = () => !signal?.aborted
  const rawFolder = (n: number) => join(destination, 'linear', String(n).padStart(4, '0'))
  const identity = (frame: number, key: string, image: string, linear: string) =>
    digest({ inputs, frame, key, spp, exposure, image, linear })
  if (request.resume) {
    for (let n = start; n < end; n++) {
      signal?.throwIfAborted()
      if (!existsSync(join(destination, 'frames', String(n).padStart(4, '0') + '.json'))) continue
      if (request.review) {
        maxPassError = Math.max(
          maxPassError,
          checkReview(destination, reviewKey, n, request.proofEv, shutter(n, samples, cuts)),
        )
        continue
      }
      const raw = verifyFilm(rawFolder(n))
      const channel = (name: string) => raw.files.find((f) => f.name === name)!.digest
      if (
        raw.width !== width ||
        raw.height !== height ||
        raw.delivery !== identity(n, raw.key, channel('rgb'), channel('radiance'))
      )
        throw Error('Incompatible sequence receipt')
      maxPassError = Math.max(maxPassError, raw.maxPassError)
    }
  }
  const run = request.resume ? resume : capture
  let cause: unknown
  const result = await run(job, {
    inputs,
    authorize,
    signal,
    async frame(n, exposures) {
      const folder = rawFolder(n)
      const weighted: { film: Film; weight: number }[] = []
      let completed: Film | undefined
      let pcmCalls = 0
      const result = await render(job, n, {
        signal,
        authorize,
        async sample(time, index) {
          try {
            const current = n === start && time === start / 24 ? first : observe(time, n, index)
            const film = await trace(current, folder, index)
            weighted.push({ film, weight: exposures[index].weight })
            return film.radiance
          } catch (error) {
            cause = error
            throw error
          }
        },
        async display(linear) {
          try {
            if (weighted.length === 1) completed = weighted[0].film
            else {
              const mid = n === start ? first : observe(n / 24, n, 0)
              checkSource(mid)
              const native = backend?.prepare(mid, policy)
              try {
                const center = native
                  ? await native.center()
                  : await sampleCenter(prepareTrace(mid, policy).integrator, width, height, () =>
                      signal?.throwIfAborted(),
                    )
                completed = combineFilms(weighted, center, linear)
              } finally {
                native?.release()
              }
            }
            // One sample carries unit weight, so this path should copy the input exactly.
            if (weighted.length === 1 && linear.some((x, i) => completed!.radiance[i] !== x))
              throw Error('Single-exposure output mismatch')
            return displayFilm(completed, exposure)
          } catch (error) {
            cause = error
            throw error
          }
        },
        center() {
          if (!completed) throw Error('Missing centre observation')
          return { depth: Float32Array.from(completed.depth), ids: Uint32Array.from(completed.instance) }
        },
        audio: () => {
          pcmCalls++
          return new Int16Array(4000)
        },
      })
      if (!result.ok) throw Error(result.error.code)
      if (!completed) throw Error('Missing linear exposure')
      const film = completed
      const rgb = result.value.rgb
      maxPassError = Math.max(maxPassError, film.maxPassError)
      try {
        if (request.review)
          reviewReceipt(
            destination,
            reviewKey,
            n,
            film,
            rgb,
            exposures,
            pcmCalls,
            signal,
            request.proofEv,
          )
        else {
          const delivery = identity(
            n,
            film.key,
            digest(rgb),
            digest(new Uint8Array(film.radiance.buffer)),
          )
          publishFilm(folder, film, { delivery, rgb, signal })
        }
      } catch (error) {
        cause = error
        throw error
      }
      request.onFrame?.(n, { paths: film.paths, maxPassError: film.maxPassError })
      return result.value
    },
  })
  if (!result.ok) throw cause ?? Error(JSON.stringify(result.error))
  const checked = await verify(result.value.manifest)
  if (!checked.ok) throw Error(JSON.stringify(checked.error))
  if (request.review)
    for (let n = start; n < end; n++)
      checkReview(destination, reviewKey, n, request.proofEv, shutter(n, samples, cuts))
  const { written, reused, manifest } = result.value
  return {
    mode,
    view,
    width,
    height,
    spp,
    samples,
    frames,
    paths,
    maxPassError,
    written,
    reused,
    manifest,
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      spp: { type: 'string' },
      seed: { type: 'string' },
      size: { type: 'string' },
      start: { type: 'string' },
      cuts: { type: 'string', multiple: true },
      frames: { type: 'string' },
      samples: { type: 'string' },
      resume: { type: 'boolean' },
      mux: { type: 'boolean' },
      native: { type: 'boolean' },
      review: { type: 'boolean' },
      ev: { type: 'string' },
      proof: { type: 'string' },
      focus: { type: 'string' },
      checkpoint: { type: 'boolean' },
    },
  })
  const [mode, view, destination] = positionals
  if (
    positionals.length !== 3 ||
    (mode !== 'still' && mode !== 'sequence') ||
    (!['both', 'all'].includes(view) && !Object.hasOwn(views, view))
  )
    throw Error(
      'Expected still|sequence structure|desert|detail|both|all DESTINATION [--size WxH] [--spp N] [--seed N] [--checkpoint] [--resume] [--start N] [--frames N] [--cuts N ...] [--samples 1|4] [--mux] [--native] [--review] [--ev STOPS] [--proof STOPS] [--focus METRES]',
    )
  if (values.size && !/^[1-9]\d*x[1-9]\d*$/.test(values.size))
    throw Error('Expected --size WIDTHxHEIGHT')
  const selected: View[] =
    view === 'both'
      ? ['structure', 'desert']
      : view === 'all'
        ? ['structure', 'desert', 'detail']
        : [view as View]
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  for (const current of selected) {
    const report = await exportScan({
      mode,
      view: current,
      destination,
      size: values.size?.split('x').map(Number) as [number, number] | undefined,
      spp: Number(values.spp ?? 16),
      seed: Number(values.seed ?? 1306),
      start: values.start === undefined ? undefined : Number(values.start),
      cuts: values.cuts?.map(Number),
      frames: values.frames === undefined ? undefined : Number(values.frames),
      samples: Number(values.samples ?? 1) as 1 | 4,
      mux: values.mux,
      native: values.native,
      review: values.review,
      ev: Number(values.ev ?? 0),
      focusM: values.focus === undefined ? undefined : Number(values.focus),
      proofEv: values.proof === undefined ? undefined : Number(values.proof),
      onFrame: (n, film) =>
        console.log(JSON.stringify({ view: current, n, ...film, at: new Date().toISOString() })),
      resume: values.resume,
      checkpoint: values.checkpoint,
      signal: controller.signal,
    })
    console.log(JSON.stringify(report))
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
