import { execFileSync } from 'node:child_process'
import { openSync, closeSync, unlinkSync, mkdirSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { describe, record, type Samples } from './stats'
import type { Frame, Day, Scene } from './day'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage, type Page } from '../../../../packages/rendering/tools/gpu-page'

// No concurrency, no retries on timeout. withGpuPage kills its own browser in finally.
async function call<T>(page: Page, name: string, arg: unknown = null, seconds = 15): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      page.evaluate<T>('globalThis.' + name + '(' + JSON.stringify(arg) + ')'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(name + ' exceeded ' + seconds + ' s')), seconds * 1000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function measure(page: Page, path: string, name: string, extent: string) {
  const { scenes, frames } = await import('./day')
  if (!Object.hasOwn(scenes, name) || !['smoke', 'quality', 'full', 'layers'].includes(extent))
    throw Error('Unknown day setting')
  const config = scenes[name as Scene]
  const { width, height } = config
  const directory = path + '.frames'
  mkdirSync(directory, { recursive: true })
  const samples: Samples = {}
  const passes: Samples = {}
  const runs = []
  const inspect = extent === 'layers'
  const layers = []
  const rounds = extent === 'full' ? 5 : 0
  for (let run = 0; run <= rounds; run++) {
    const capture = run === rounds
    const role = capture ? 'capture' : run ? 'measure' : 'warmup'
    const readyMs = await call<number>(page, 'startDay', [name, inspect], 55)
    const sequence: Frame[] = []
    for (let i = 0; i < (inspect || extent === 'smoke' ? 1 : frames); i++) {
      const { pixels, data, right } = await call<Awaited<ReturnType<Day['next']>>>(
        page,
        'advanceDay',
        capture,
        15,
      )
      if (data.seq !== i) throw Error('Wrong frame')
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
      if (role === 'measure') {
        const phase = i ? 'later' : 'first'
        for (const field of ['submitMs', 'idleMs', 'gpu', 'lastGpu', 'simulationMs', 'upload'] as const)
          if (data[field] !== null) record(samples, phase + '.' + field, data[field])
        if (i && data.submissions.length === 1) for (const [id, t] of data.passes) record(passes, id, t)
      }
      sequence.push(data)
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
    runs.push({ role, readyMs, released, sequence })
    console.log(name, role, run, Math.round(readyMs), 'ms to open')
  }
  return { name, config, extent, summary: describe(samples), passes: describe(passes), runs, layers }
}

export async function gpu(api: string, scene: string, path: string, name: string, extent: string) {
  if (!['webgpu', 'webgl2'].includes(api) || !['field', 'sky', 'cells', 'day'].includes(scene))
    throw Error('gpu <path.json> webgpu|webgl2 field|sky|cells|day')
  const lock = join(tmpdir(), 'everlight-execution-gpu.lock')
  const fd = openSync(lock, 'wx')
  try {
    const processes = execFileSync('ps', ['-ax', '-o', 'pid=,args='], { encoding: 'utf8' })
    if (
      processes
        .split('\n')
        .some(
          (line) =>
            /^\s*\d+\s+(?:\S*\/)?node\s+.*(?:tests\/gpu\/|tools\/render\.ts)/.test(line) ||
            /^\s*\d+\s+[^;]*?(?:chrome|chromium)[^;]*? --headless/i.test(line),
        )
    )
      throw Error('A GPU test or headless browser is already in use. Stop this run.')
    return await withGpuPage(
      fileURLToPath(new URL('./page.ts', import.meta.url)),
      async (page, { browser }) => {
        const adapter = await call(page, 'openMeter', api)
        const data =
          scene === 'day'
            ? await measure(page, path, name, extent)
            : await call(page, 'probe', scene, 25)
        const stats = await call(page, 'finishMeter')
        return { kind: scene, api, browser: browser.version(), adapter, data, stats }
      },
      { gpu: 'profile', viewport: { width: 640, height: 360 } },
    )
  } finally {
    closeSync(fd)
    unlinkSync(lock)
  }
}
