import { PNG } from 'pngjs'
import { describe, distribution, record, type Samples } from './stats'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tape } from '../battle'
import { counts, type TimingBook } from './timing'
import { validatePredecessor, nativeFrame } from './resolution'
import type { DeviceInfo } from './page'
import { within } from '../../../../packages/rendering/tools/gpu-guard'
import type { Frame, Day, Scene } from './day'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage, type Page } from '../../../../packages/rendering/tools/gpu-page'

// No concurrency, no retries on timeout. withGpuPage kills its own browser in finally.
async function call<T>(page: Page, name: string, arg: unknown = null, seconds = 15): Promise<T> {
  return within(name, seconds * 1000, () =>
    page.evaluate<T>('globalThis.' + name + '(' + JSON.stringify(arg) + ')'),
  )
}

type Progress = {
  api: string
  scene: string
  name: string
  extent: string
  run: string
  browser?: string
  adapter?: DeviceInfo
  last?: Frame
  resources?: unknown
}

async function measure(page: Page, path: string, progress: Progress) {
  const { name, extent } = progress
  const { scenes, frames } = await import('./day')
  if (
    !Object.hasOwn(scenes, name) ||
    !['smoke', 'short', 'quality', 'full', 'layers', 'playback'].includes(extent)
  )
    throw Error('Unknown day setting')
  const config = scenes[name as Scene]
  const { width, height } = config
  if (extent === 'playback') {
    const readyMs = await call<number>(page, 'startDay', [name, false], 55)
    const timestamps = await call<number[]>(page, 'playDay')
    const intervals = timestamps.slice(1).map((t, i) => t - timestamps[i])
    const released = await call(page, 'endDay')
    return {
      name,
      config,
      tape,
      extent,
      readyMs,
      released,
      timestamps,
      intervals,
      summary: distribution(intervals),
    }
  }
  const directory = path + '.frames'
  mkdirSync(directory, { recursive: true })
  const samples: Samples = {}
  const passes: Samples = {}
  const worst: Record<string, { run: number; seq: number; value: number }> = {}
  const runs = []
  const inspect = extent === 'layers'
  const layers = []
  const rounds = extent === 'full' ? 5 : 0
  for (let run = 0; run <= rounds; run++) {
    const capture = run === rounds
    const role = capture ? 'capture' : run ? 'measure' : 'warmup'
    const readyMs = await call<number>(page, 'startDay', [name, inspect], 55)
    const sequence: Frame[] = []
    const length = inspect || extent === 'smoke' ? 1 : extent === 'short' ? 7 : frames
    for (let i = 0; i < length; i++) {
      const { pixels, data, right } = await call<Awaited<ReturnType<Day['next']>>>(
        page,
        'advanceDay',
        [capture, i === length - 1],
        15,
      )
      if (data.seq !== i) throw Error('Wrong frame')
      nativeFrame(config, progress.adapter!.viewport, data)
      progress.last = data
      if (capture) {
        if (!pixels) throw Error('Missing readback')
        const image = new PNG({ width, height })
        image.data = Buffer.from(pixels, 'base64')
        writeFileSync(join(directory, i + '.png'), PNG.sync.write(image))
        if (config.views > 1) {
          if (!right) throw Error('Missing second view')
          image.data = Buffer.from(right, 'base64')
          writeFileSync(join(directory, i + '.right.png'), PNG.sync.write(image))
        }
      }
      sequence.push(data)
    }
    const replies = await call<ReturnType<TimingBook['frame']>[]>(
      page,
      'frameTimings',
      sequence.map(({ submissions, idleMs }) => ({ submissions, idleMs })),
    )
    for (const [i, data] of sequence.entries()) {
      Object.assign(data, replies[i])
      if (role === 'measure') {
        const phase = i ? 'later' : 'first'
        for (const field of [
          'submitMs',
          'idleMs',
          'gpu',
          'lastGpu',
          'simulationMs',
          'upload',
        ] as const) {
          const value = data[field],
            key = phase + '.' + field
          if (value === null) continue
          record(samples, key, value)
          if (!worst[key] || value > worst[key].value) worst[key] = { run, seq: i, value }
        }
        if (i && data.gpu !== null) for (const [id, t] of data.passes) record(passes, id, t)
      }
    }
    if (inspect) {
      // Retention changes allocation. Never use this run for timing or memory comparisons.
      for (const id of [
        'scene.depth',
        'gbuffer.albedo',
        'gbuffer.normal',
        'gbuffer.material',
        'shadow.noisy',
        'lighting.shadow',
        'scene.color',
        'exposure.state',
        'display.color',
      ]) {
        const { bytes, ...size } = await call<Awaited<ReturnType<Day['layer']>>>(page, 'readLayer', id)
        writeFileSync(join(directory, id + '.f32'), Buffer.from(bytes, 'base64'))
        layers.push({ id, ...size })
      }
    }
    const released = await call(page, 'endDay')
    progress.resources = released
    runs.push({ role, readyMs, released, sequence })
    console.log(name, role, run, Math.round(readyMs), 'ms to open')
  }
  const measured = runs.filter((r) => r.role === 'measure')
  const first = counts(measured.map((r) => r.sequence[0]))
  const later = counts(measured.flatMap((r) => r.sequence.slice(1)))
  // Only after all measured views and the unmodified display capture have been closed.
  // This retained diagnostic has its own timing book and contributes no cost samples.
  if (extent === 'full' && process.env.EVERLIGHT_YARD_MASKS === '1') {
    const { packMask, maskTape } = await import('./yard-regions')
    const packed = []
    await call(page, 'startDay', [name, true, true], 55)
    for (const capture of runs.at(-1)!.sequence) {
      const row = await call<Awaited<ReturnType<typeof import('./yard-masks').readMasks>>>(
        page,
        'advanceMasks',
      )
      nativeFrame(config, progress.adapter!.viewport, row.data)
      packed.push(packMask(row, capture))
      progress.last = row.data
    }
    progress.resources = await call(page, 'endDay')
    const masks = maskTape(progress.adapter!.key, width, height, packed)
    writeFileSync(path + '.regions.json', JSON.stringify(masks) + '\n', { flag: 'wx' })
  }
  return {
    name,
    config,
    tape,
    extent,
    summary: describe(samples),
    worst,
    first,
    later,
    passes: describe(passes),
    runs,
    layers,
  }
}

async function gravel(page: Page, progress: Progress, viewport: DeviceInfo['viewport']) {
  const { name, extent: tap } = progress
  const { frames, scenes } = await import('./day')
  const config = scenes[name as Scene]
  const source = await call(page, 'startGravel', [name, tap], 55)
  const sequence = []
  for (let i = 0; i < frames; i++) {
    const row = await call<Awaited<ReturnType<typeof import('./gravel').readGround>>>(
      page,
      'stepGravel',
      tap,
    )
    nativeFrame(config, viewport, row)
    sequence.push(row)
  }
  await call(page, 'endGravel')
  return { name, config, tape, tap, source, sequence }
}

export async function gpu(api: string, scene: string, path: string, name: string, extent: string) {
  if (!['webgpu', 'webgl2'].includes(api) || !['field', 'sky', 'cells', 'day', 'gravel'].includes(scene))
    throw Error('gpu <path.json> webgpu|webgl2 field|sky|cells|day|gravel')
  const progress: Progress = { api, scene, name, extent, run: randomUUID() }
  try {
    const { scenes } = await import('./day')
    if (scene === 'gravel' && !['control', ...(await import('./gravel')).taps].includes(extent))
      throw Error('Expected a gravel diagnostic tap')
    const fullScene = scene === 'day' || scene === 'gravel'
    const config = fullScene && Object.hasOwn(scenes, name) ? scenes[name as Scene] : undefined
    if (fullScene && (!config || (scene === 'gravel' && config.views !== 1)))
      throw Error('Unknown day setting')
    const previous = validatePredecessor(api, config, process.env.EVERLIGHT_GPU_720)
    const viewport = config
      ? { width: config.width, height: config.height }
      : { width: 640, height: 360 }
    return await withGpuPage(
      fileURLToPath(new URL('./page.ts', import.meta.url)),
      async (page, { browser }) => {
        progress.browser = browser.version()
        const adapter = (progress.adapter = await call<DeviceInfo>(page, 'openMeter', [
          api,
          progress.run,
        ]))
        previous?.(progress.browser, adapter)
        progress.resources = await call(page, 'resources')
        const data =
          scene === 'gravel'
            ? await gravel(page, progress, adapter.viewport)
            : scene === 'day'
              ? await measure(page, path, progress)
              : await call(page, 'probe', scene, 25)
        const { stats, anomalies } = await call<{ stats: unknown; anomalies: unknown }>(
          page,
          'finishMeter',
        )
        return { kind: scene, api, browser: progress.browser, adapter, data, stats, anomalies }
      },
      {
        gpu: 'profile',
        viewport,
        tsconfig: fileURLToPath(new URL('../../tsconfig.joint.json', import.meta.url)),
      },
    )
  } catch (error) {
    mkdirSync(dirname(path), { recursive: true })
    const failure = path + '.' + progress.run + '.partial.json'
    writeFileSync(failure, JSON.stringify({ partial: true, ...progress, error: String(error) }) + '\n', {
      flag: 'wx',
    })
    throw Error('GPU session stopped, see ' + failure, { cause: error })
  }
}
