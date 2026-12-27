import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { cpus, release, totalmem, loadavg } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage, type Page } from '../../../packages/rendering/tools/gpu-page'
import type { Calls as MainCalls } from './page'
import type { OptionCalls } from './option-page'
import { bounded, limits } from './guard'
import { folder } from './freeze'
import { driver } from './profile'
import { sourceFor } from './builds'
import type { Api, Height } from './route'

type Calls = MainCalls & OptionCalls
const optionEntry = fileURLToPath(new URL('./option-page.ts', import.meta.url))
const entry = fileURLToPath(new URL('./page.ts', import.meta.url))
const stop = join(folder, 'STOP.json')
function channel(page: Page) {
  let error: Error | undefined
  const fail = (message: string) => (error ??= Error(message))
  page.on('crash', () => fail('Page crashed'))
  page.on('pageerror', (e) => fail(e.message))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type()) && !/GPU stall due to ReadPixels/.test(m.text()))
      fail(m.text())
  })
  return async function call<K extends keyof Calls>(
    name: K,
    arg?: Parameters<Calls[K]>[0],
    ms: number = limits.frame,
  ): Promise<Awaited<ReturnType<Calls[K]>>> {
    if (error) throw error
    const expression =
      'globalThis.graphics(' + JSON.stringify(name) + ',' + JSON.stringify(arg ?? null) + ')'
    const result = await bounded(
      name,
      () => page.evaluate<Awaited<ReturnType<Calls[K]>>>(expression),
      ms,
    )
    if (error) throw error
    return result
  }
}
export type Channel = ReturnType<typeof channel>

export type Config = {
  api: Api
  height: Height
  path: string
  input: string
  version?: string
  validation?: string
  timerPage?: string
  optionPage?: true
}
export async function session<T>(
  config: Config,
  work: (call: Channel, record: (data: unknown) => void) => Promise<T>,
) {
  if (config.optionPage && !config.timerPage) throw Error('Pin the timer for the option probe')
  const { api, height, path, input } = config
  const width = (height * 16) / 9
  const dir = dirname(path)
  mkdirSync(dir, { recursive: true })
  if (existsSync(stop)) throw Error('Previous hardware fault. Examine ' + stop)
  if (existsSync(path)) throw Error('Already recorded ' + path)
  const source = sourceFor(config.version ?? 'baseline', height, config.validation, config.timerPage)
  const id = randomUUID()
  const temp = path + '.' + id + '.partial'
  const before = cpus()
  const start = {
    load: loadavg(),
    driver: driver.name,
    flags: driver.args,
    batchSize: driver.batchSize,
    id,
    api,
    input,
    width,
    height,
    started: new Date().toISOString(),
    head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    cpu: cpus()[0].model,
    os: release(),
    bytes: totalmem(),
    node: process.version,
  }
  writeFileSync(temp, JSON.stringify(start) + '\n', { flag: 'wx' })
  function record(data: unknown) {
    appendFileSync(temp, JSON.stringify(data) + '\n')
  }
  try {
    const result = await withGpuPage(
      config.optionPage ? optionEntry : entry,
      async (page, { browser }) => {
        const call = channel(page)
        const gpu = await call(
          'open',
          { api, beforeFlush: driver.name === 'commands', batchSize: driver.batchSize },
          limits.small,
        )
        if (!source.info.script) throw Error('Missing bundle digest')
        record({ browser: browser.version(), gpu, build: source.info })
        if (gpu.viewport[0] !== width || gpu.viewport[1] !== height) throw Error('Viewport mismatch')
        if (
          driver.name === 'opengl' &&
          (api !== 'webgl2' ||
            /Metal Renderer|SwiftShader/i.test(gpu.adapter.name) ||
            !/OpenGL/i.test(gpu.adapter.name))
        )
          throw Error('Requested OpenGL backend is unavailable ' + JSON.stringify(gpu.adapter))
        const data = await work(call, record)
        const stats = await call('finish')
        record({ stats })
        return { ...start, browser: browser.version(), gpu, build: source.info, stats, data }
      },
      { gpu: 'profile', args: driver.args, viewport: { width, height }, plugins: [source.plugin] },
    )
    const usage = cpus().map(({ times }, i) => {
      const total = (t: typeof times) => Object.values(t).reduce((s, v) => s + v, 0)
      const previous = before[i].times
      return 1 - (times.idle - previous.idle) / Math.max(1, total(times) - total(previous))
    })
    const environment = { usage, loadAfter: loadavg(), finished: new Date().toISOString() }
    writeFileSync(temp, JSON.stringify({ ...result, environment }) + '\n')
    renameSync(temp, path)
    return result
  } catch (reason) {
    const error =
      reason instanceof Error
        ? (reason.stack ?? reason.message) + ' ' + String(reason.cause ?? '')
        : String(reason)
    const failure = { id, path: temp, error, stopped: new Date().toISOString() }
    record(failure)
    if (
      /timed out|timeout|device[ ._-]?lost|context (?:was )?lost|crash|target .*closed|gpu hang|unresponsive|reset by|terminated unexpectedly/i.test(
        error,
      )
    )
      writeFileSync(stop, JSON.stringify(failure, null, 2), { flag: 'wx' })
    throw reason
  }
}
