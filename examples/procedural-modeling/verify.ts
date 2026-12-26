// Functional checks only. Always use a fresh output directory for each pair of API runs.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import { acquireLock, within, type Api } from './measure-evidence'
import { poses, size, subjects } from './verify-scene'
import type { startView } from './verify-view'

type View = Awaited<ReturnType<typeof startView>>
type Shot = Awaited<ReturnType<View['draw']>>
type Audit = ReturnType<View['finish']>
async function run(base: string, stage: keyof typeof subjects, api: Api) {
  const root = resolve(base, stage)
  const dir = join(root, api)
  mkdirSync(root, { recursive: true })
  for (const other of ['webgl2', 'webgpu']) {
    const file = join(root, other, 'report.json')
    if (existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).status !== 'complete')
      throw Error('Stop and inspect the previous run: ' + file)
  }
  mkdirSync(dir)
  const report = {
    stage,
    api,
    size,
    build: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    stamp: new Date().toISOString(),
    browser: '',
    adapter: '',
    status: 'running',
    step: 'lock',
    error: '',
    frames: [] as (Shot & { image: string; sha256: string })[],
    resources: [] as Audit[],
  }
  function save(step: string) {
    report.step = step
    writeFileSync(join(dir, 'pending.json'), JSON.stringify(report, null, 2) + '\n')
    renameSync(join(dir, 'pending.json'), join(dir, 'report.json'))
  }
  save('lock')
  let unlock: (() => void) | undefined
  try {
    unlock = acquireLock(join(tmpdir(), 'everlight-execution-gpu.lock'), {
      pid: process.pid,
      api,
      stage,
      dir,
    })
    save('processes')
    const busy = execFileSync('ps', ['-ax', '-o', 'pid=,args='], { encoding: 'utf8' })
      .split('\n')
      .find(
        (line) =>
          Number(line.trim().split(/\s/)[0]) !== process.pid &&
          (/^\s*\d+\s+(?:\S*\/)?node\s+.*(?:tests\/gpu\/|tools\/render\.ts|\/measure\.ts\s|measure\/gpu\.ts|\/measure\/main\.ts|\/verify\.ts\s)/.test(
            line,
          ) ||
            /^\s*\d+\s+[^;]*?(?:chrome|chromium)[^;]*? --headless/i.test(line)),
      )
    if (busy) throw Error('GPU process already running: ' + busy.match(/\d+/)?.[0])
    save('browser')
    await withGpuPage(
      fileURLToPath(new URL('./verify-page.ts', import.meta.url)),
      async (page, { browser }) => {
        report.browser = browser.version()
        save('device')
        report.adapter = await within('device', 25000, () =>
          page.evaluate<string>('globalThis.openInspection(' + JSON.stringify(api) + ')'),
        )
        if (!report.adapter || /swiftshader|llvmpipe|software/i.test(report.adapter))
          throw Error('Hardware adapter required')
        for (const subject of subjects[stage]) {
          save(subject + ' setup')
          await within(report.step, 55000, () =>
            page.evaluate('globalThis.startInspection(' + JSON.stringify(subject) + ')'),
          )
          for (const pose of poses) {
            save(subject + ' ' + pose)
            await within(report.step, 15000, async () => {
              const frame = await page.evaluate<Shot>(
                'globalThis.drawInspection(' + JSON.stringify(pose) + ')',
              )
              if (frame.subject !== subject || frame.pose !== pose) throw Error('Stale view')
              const png = await page.screenshot({ timeout: 15000 })
              const image = subject + '-' + pose + '.png'
              writeFileSync(join(dir, image), png)
              report.frames.push({
                ...frame,
                image,
                sha256: createHash('sha256').update(png).digest('hex'),
              })
            })
          }
          save(subject + ' release')
          report.resources.push(
            await within(report.step, 15000, () => page.evaluate<Audit>('globalThis.endInspection()')),
          )
        }
        save('idle')
        await within(report.step, 15000, () => page.evaluate('globalThis.closeInspection()'))
      },
      { viewport: { width: size[0], height: size[1] } },
    )
    report.status = 'complete'
    save('complete')
    console.log(stage, api, report.adapter, report.browser, report.frames.length, report.resources)
  } catch (e) {
    report.status = 'failed'
    report.error = String(e)
    save(report.step)
    throw e
  } finally {
    unlock?.()
  }
}
const [, , base, stage, api] = process.argv
if (!base || !Object.hasOwn(subjects, stage) || (api !== 'webgl2' && api !== 'webgpu'))
  throw Error('verify.ts <output> <stage> webgl2|webgpu')
await run(base, stage as keyof typeof subjects, api)
