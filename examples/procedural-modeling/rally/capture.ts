import { mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from '../../../packages/rendering/tools/gpu-page'
import { within, type Api } from '../measure-evidence'
import { checkGpuProcesses } from '../verify-processes'
import { createHash } from 'node:crypto'
import { dimensions, retainComparison, type ShotFrame } from './shots'
import type { Submission } from './page'
import type { Stage } from './photography'
import type { Variant } from './page'
import { edited } from './parts'

export const quick: ShotFrame[] = [
  { name: 'front', shot: 'Bfront' },
  { name: 'rear', shot: 'Brear' },
  { name: 'lamp', shot: 'Dlamp' },
  { name: 'wheel', shot: 'Dtire' },
  { name: 'cabin', shot: 'Dseat', state: { door: 65 } },
  { name: 'dial', shot: 'Ddial' },
  { name: 'steer', shot: 'Bfront', state: { steer: 0.48 } },
  { name: 'paint', shot: 'Bfront', state: { steer: 0.48, red: true } },
  { name: 'action', shot: 'Bfront', state: edited },
  { name: 'reflection', shot: 'Dgap', style: 'stripes', sweep: 42 },
]
export async function capture(
  dir: string,
  api: Api,
  jobs: ShotFrame[],
  width = 1600,
  height = 900,
  variant: Variant = 'M0R0',
  stage: Stage = 'photo',
  compare = false,
) {
  if (!['webgl2', 'webgpu'].includes(api)) throw Error('Expected webgl2 or webgpu')
  mkdirSync(dir)
  const report = {
    build: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    api,
    variant,
    lightingStage: stage,
    compare,
    width,
    height,
    stage: 'reserved',
    browser: '',
    adapter: '',
    preparations: [] as { trajectory: string; frames: { frame: number; faces: number }[] }[],
    frames: [] as unknown[],
    resources: [] as unknown[],
    optics: null as unknown,
  }
  const save = (stage: string) => {
    report.stage = stage
    writeFileSync(join(dir, 'next.json'), JSON.stringify(report, null, 2))
    renameSync(join(dir, 'next.json'), join(dir, 'report.json'))
  }
  save('lock')
  try {
    // withGpuPage owns the cross-process lock through browser teardown.
    checkGpuProcesses()
    save('browser')
    await withGpuPage(
      fileURLToPath(new URL('./page.ts', import.meta.url)),
      async (page, { browser }) => {
        report.browser = browser.version()
        if (variant.endsWith('R1'))
          for (const name of ['studio', 'outdoor']) {
            await page.route('**/lighting/' + name + '.rgba16f.gz', (route) =>
              route.fulfill({
                path: fileURLToPath(new URL('./lighting/' + name + '.rgba16f.gz', import.meta.url)),
                contentType: 'application/octet-stream',
              }),
            )
          }
        const call = <T>(n: string, arg?: unknown) =>
          page.evaluate<T>('globalThis.' + n + '(' + JSON.stringify(arg ?? null) + ')')
        save('probe')
        report.adapter = await within('probe', 25000, () => call<string>('probe', api))
        if (!report.adapter || /software|llvmpipe|swiftshader/i.test(report.adapter))
          throw Error('No hardware')
        const chrome = await page.context().newCDPSession(page)
        // Keep native compositor PNGs. Faster lossless compression avoids spending most of a
        // motion replay deflating display dither. Device submission is still awaited first.
        const screenshot = () =>
          within('screenshot', 15000, async () => {
            const { data } = await chrome.send('Page.captureScreenshot', {
              format: 'png',
              fromSurface: true,
              optimizeForSpeed: true,
            })
            return Buffer.from(data, 'base64')
          })
        let active = ''
        async function dispose() {
          report.resources.push(await within('release', 15000, () => call('closeScene')))
        }
        for (const job of jobs) {
          const style = job.style ?? 'studio'
          const [w, h] = jobs === quick ? [width, height] : dimensions(job)
          const motion = variant.endsWith('R1') && job.motion !== undefined
          const next = [style, w, h, motion ? (job.full ? 'detail' : 'auto') : ''].join('-')
          if (active !== next) {
            if (active) await dispose()
            save('setup ' + next)
            await page.setViewportSize({ width: w, height: h })
            await within('scene', 55000, () => call('setup', [w, h, style, false, variant, stage]))
            if (motion) {
              if (job.motion !== 0) throw Error('Incomplete trajectory')
              const frames = []
              for (let i = 0; i < 6; i++) {
                const row = await within('probe face', 15000, () =>
                  call<{ frame: number; faces: number }>('warmProbe'),
                )
                if (row.frame !== i || row.faces !== 2) throw Error('Missing studio probe face')
                frames.push(row)
              }
              report.preparations.push({ trajectory: job.name, frames })
            }
            active = next
          }
          if (report.frames.length % 30 === 0 || job.motion === undefined) save(job.name)
          report.stage = job.name
          {
            const sample = await within(job.name, 15000, () => call<Submission>('draw', job))
            if (
              ['steer', 'center', 'paint', 'restore'].includes(job.name) &&
              (sample.created || sample.geometryBytes)
            )
              throw Error('Unexpected geometry transfer')
            if (sample.revision !== sample.state.revision) throw Error('Stale submission')
            const samples = sample.first ? [sample.first] : []
            let initial
            if (
              variant.endsWith('R1') &&
              stage === 'photo' &&
              job.motion === undefined &&
              job.sweep === undefined &&
              !job.audit
            ) {
              const start = await screenshot()
              writeFileSync(join(dir, job.name + '-first.png'), start, { flag: 'wx' })
              initial = createHash('sha256').update(start).digest('hex')
              for (let i = 1; i < 32; i++)
                samples.push(await within(job.name + ' sample ' + i, 15000, () => call('settle')))
            }
            if (compare && !retainComparison(job)) {
              report.frames.push({ ...job, ...sample, width: w, height: h })
              continue
            }
            const bytes = await screenshot()
            writeFileSync(join(dir, job.name + '.png'), bytes, { flag: 'wx' })
            if (bytes.readUInt32BE(16) !== w || bytes.readUInt32BE(20) !== h)
              throw Error('Resolution mismatch')
            report.frames.push({
              ...job,
              ...sample,
              ...(samples.length ? { samples, initial } : {}),
              width: w,
              height: h,
              sha256: createHash('sha256').update(bytes).digest('hex'),
            })
            console.log(api, job.name, sample.geometryBytes)
          }
        }
        if (active) await dispose()
        await chrome.detach()
        save('optics')
        report.optics = await within('optics', 15000, () => call('glass'))
        await within('release', 15000, () => call('release'))
      },
      { viewport: { width, height } },
    )
    save('complete')
    return report
  } catch (err) {
    save('failed: ' + report.stage + ' ' + String(err))
    throw err
  }
}
if (import.meta.main) {
  const variant = process.argv[4] ?? 'M0R0'
  if (!['M0R0', 'M1R0', 'M0R1', 'M1R1'].includes(variant)) throw Error('Unknown comparison')
  await capture(process.argv[2], process.argv[3] as Api, quick, 1600, 900, variant as Variant)
}
