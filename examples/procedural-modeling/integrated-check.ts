import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import { acquireLock, within, type Api } from './measure-evidence'
import { checkGpuProcesses } from './verify-processes'
import type { Subject, Route, openInspection } from './integrated-scene'

type View = Awaited<ReturnType<typeof openInspection>>
type Shot = Omit<Awaited<ReturnType<View['draw']>>, 'observation'>
type Capture = Shot & { image: string; sha256: string; elapsed: number; observationFile?: string }
type Job = { subject: Subject; mode: Route; last: number }
export type Evidence = {
  api: Api
  build: string
  status: 'running' | 'complete' | 'failed'
  step: string
  browser?: string
  adapter?: string
  error?: string
  captures: Capture[]
  resources: ReturnType<View['finish']>[]
}

/** Run one exclusive, bounded device inspection. A reserved output is never silently replaced. */
export async function captureFrames(dir: string, api: Api, jobs: Job[], measurement = false) {
  const report: Evidence = {
    api,
    build: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    status: 'running',
    step: 'reserve',
    captures: [],
    resources: [],
  }
  mkdirSync(dir)
  const save = (step: string) => {
    report.step = step
    writeFileSync(join(dir, 'pending.json'), JSON.stringify(report, null, 2) + '\n')
    renameSync(join(dir, 'pending.json'), join(dir, 'report.json'))
  }
  save('lock')
  let release: (() => void) | undefined
  try {
    release = acquireLock(join(tmpdir(), 'everlight-execution-gpu.lock'), { pid: process.pid, api, dir })
    save('processes')
    checkGpuProcesses()
    save('browser')
    await withGpuPage(
      fileURLToPath(new URL('./integrated-page.ts', import.meta.url)),
      async (page, { browser }) => {
        report.browser = browser.version()
        function call<T>(name: string, input?: unknown) {
          return page.evaluate<T>('globalThis.' + name + '(' + JSON.stringify(input ?? null) + ')')
        }
        save('device')
        report.adapter = await within('device', 25000, () => call<string>('startDevice', api))
        if (!report.adapter || /software|llvmpipe|swiftshader/i.test(report.adapter))
          throw Error('Hardware adapter unavailable')
        for (const { subject, mode, last } of jobs) {
          save(subject + ' setup')
          await within(report.step, 55000, () => call('setup', [subject, mode]))
          for (let tick = 0; tick <= last; tick++) {
            const name = subject + '-' + tick
            save(name)
            await within(name, 15000, async () => {
              const start = performance.now()
              const shot = await call<Shot>('advance', tick)
              if (
                !shot.sample ||
                shot.tick !== tick ||
                shot.frame !== tick ||
                shot.subject !== subject ||
                shot.revision !== tick
              )
                throw Error('Frame identity mismatch')
              const png = await page.screenshot({ timeout: 15000 })
              const elapsed = performance.now() - start
              const image = name + '.png'
              writeFileSync(join(dir, image), png)
              const captured: Capture = {
                ...shot,
                image,
                sha256: createHash('sha256').update(png).digest('hex'),
                elapsed,
              }
              if (measurement) {
                const observed = await call<string>('observation')
                if (!observed) throw Error('Missing CPU observation')
                captured.observationFile = name + '.json'
                writeFileSync(join(dir, captured.observationFile), observed)
              }
              report.captures.push(captured)
              console.log(
                api,
                name,
                shot.sample.hit.part,
                shot.sample.pixel,
                shot.geometryBytes,
                'bytes',
              )
            })
          }
          save(subject + ' release')
          report.resources.push(
            await within(report.step, 15000, () => call<ReturnType<View['finish']>>('release')),
          )
        }
        save('idle')
        await within('idle', 15000, () => call('finishDevice'))
      },
    )
    report.status = 'complete'
    save('complete')
    return report
  } catch (error) {
    report.status = 'failed'
    report.error = String(error)
    save(report.step)
    throw error
  } finally {
    release?.()
  }
}

if (import.meta.main) {
  const [base, api] = process.argv.slice(2)
  if (!base || (api !== 'webgl2' && api !== 'webgpu'))
    throw Error('integrated-check.ts <output> webgl2|webgpu')
  const root = resolve(base, 'functional')
  mkdirSync(root, { recursive: true })
  for (const other of ['webgl2', 'webgpu']) {
    const dir = join(root, other)
    if (
      existsSync(dir) &&
      JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).status !== 'complete'
    )
      throw Error('Interrupted run: ' + dir)
  }
  const result = await captureFrames(join(root, api), api, [
    { subject: 'B04', mode: 'partial', last: 3 },
    { subject: 'B05', mode: 'partial', last: 3 },
    { subject: 'plant', mode: 'partial', last: 2 },
  ])
  console.log(result.adapter, result.resources)
}
