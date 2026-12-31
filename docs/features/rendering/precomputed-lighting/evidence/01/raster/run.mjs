// node --import tsx .../run.mjs OUT MODE FRAMES [API,...] [INDEX,...] [TRIALS]
import { within } from '../../../../../../../packages/rendering/tools/gpu-guard.ts'
import { whenAvailable } from '../../../../../../../packages/rendering/tools/offline/trace-lock.mjs'
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { cpus, release, totalmem } from 'node:os'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const [dir, mode, length, apis = 'webgpu,webgl2', indices = '0,1,2,3,4', reps = '1'] =
  process.argv.slice(2)
const sizes = [
  [1080, 1920],
  [1920, 1080],
  [1280, 1920],
  [2582, 1080],
  [1400, 1960],
]
const frames = Number(length)
if (mode === 'room') assert(indices === '1' && frames === 42)
else if (mode === 'cost') assert(indices === '1' && frames === 336)
else assert(['live', 'preview'].includes(mode) && [4, 60, 720].includes(frames))
const src = fileURLToPath(
  new URL(['room', 'cost'].includes(mode) ? mode + '.mjs' : 'entry.mjs', import.meta.url),
)
const code = (
  await build({
    entryPoints: [src],
    bundle: true,
    write: false,
    logLevel: 'error',
    tsconfig: 'tsconfig.json',
    minify: true,
    target: 'esnext',
    format: 'iife',
  })
).outputFiles[0].text
const hash = createHash('sha256').update(code).digest('hex')
const host = {
  cpu: cpus()[0].model,
  memory: totalmem(),
  os: release(),
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
}
mkdirSync(dir, { recursive: true })
for (let repeat = 0; repeat < Number(reps); repeat++)
  for (const index of indices.split(',').map(Number))
    for (const api of apis.split(',')) {
      const size = sizes[index]
      assert(size && ['webgpu', 'webgl2'].includes(api))
      const key = [mode, index, api, frames, repeat].join('-')
      const file = join(dir, key + '.json.gz')
      if (existsSync(file)) continue
      const job = {
        mode,
        frames,
        index,
        api,
        size,
        detail: index === 4,
        shot: [0, 2].includes(index) ? 0 : 1,
        repeat,
      }
      await whenAvailable(async () => {
        const report = { job, host, hash, at: new Date().toISOString(), errors: [], warnings: [] }
        let browser
        try {
          await within(key, 90000, async () => {
            browser = await chromium.launch({
              channel: 'chrome',
              chromiumSandbox: true,
              ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
              timeout: 15000,
            })
            const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
            report.adapter = gpu.auxAttributes.glRenderer
            report.chrome = browser.version()
            assert(report.adapter && !/swiftshader|llvmpipe|software/i.test(report.adapter))
            const page = await browser.newPage({
              viewport: { width: size[0], height: size[1] },
              deviceScaleFactor: 1,
            })
            page.on('pageerror', (e) => report.errors.push(String(e).slice(0, 1000)))
            page.on('console', (m) => {
              if (m.type() === 'error' && report.errors.length < 4)
                report.errors.push(m.text().slice(0, 1000))
              if (m.type() === 'warning' && report.warnings.length < 3)
                report.warnings.push(m.text().slice(0, 400))
            })
            const url = 'http://127.0.0.1:5194/'
            await page.route('**/*', (r) =>
              r.request().url() === url
                ? r.fulfill({
                    contentType: 'text/html',
                    headers: {
                      'Cross-Origin-Opener-Policy': 'same-origin',
                      'Cross-Origin-Embedder-Policy': 'require-corp',
                    },
                    body: '<!doctype html><style>body{margin:0}canvas{display:block}</style><canvas></canvas>',
                  })
                : r.abort(),
            )
            await page.goto(url)
            await page.addScriptTag({ content: code })
            report.data = await page.evaluate(async (job) => {
              try {
                return await globalThis.trial(job)
              } catch (e) {
                return { ...globalThis.run, error: String(e).slice(0, 1200) }
              }
            }, job)
            if (report.data.error) report.errors.push(report.data.error)
          })
        } finally {
          await browser?.close()
        }
        if (report.errors.length) console.log(key, report.errors[0])
        writeFileSync(file, gzipSync(JSON.stringify(report)), { flag: 'wx' })
        console.log(
          key,
          report.adapter,
          report.data.segments?.map((s) => [
            s.name,
            s.rows.length,
            Math.round(s.end - s.start),
            s.timerCount,
          ]),
          report.errors.length,
        )
      })
    }
