// One guarded real-device job per process, including cold compilation and readback.
import { build } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { digest, names } from './metrics.mjs'
import { withGpuLock, within } from '../gpu-guard.ts'
import { gzipSync } from 'node:zlib'
import { read, budget } from './metrics.mjs'
const [dir, api, name, id] = process.argv.slice(2)
const { still, clip } = read('shots')
const { machine } = read('criteria')
assert(['webgl2', 'webgpu'].includes(api) && names.slice(0, 3).includes(name) && /^[0-3]$/.test(id))
const stem = [api, name, id].join('.')
const paths = JSON.parse(readFileSync('tsconfig.json', 'utf8')).compilerOptions.paths
const entry = join(dirname(fileURLToPath(import.meta.url)), 'budget-device-entry.mjs')
const bundle = async () => {
  const program = await build({
    configFile: false,
    logLevel: 'error',
    plugins: [
      {
        name: 'source',
        resolveId(id) {
          if (paths[id]) return resolve(paths[id][0])
        },
      },
    ],
    build: { target: 'esnext', write: false, lib: { entry, formats: ['iife'], name: 'Observation' } },
  })
  return program[0].output[0].code
}
const report = { api, name, id, host: process.version, errors: [], warnings: [] }
mkdirSync(dir, { recursive: true })
await withGpuLock(async () => {
  let browser
  report.started = new Date().toISOString()
  const started = performance.now()
  try {
    await within(stem, budget.deviceTimeoutS * 1000, async () => {
      const code = await bundle()
      report.bundle = digest(code)
      browser = await chromium.launch({
        channel: 'chrome',
        chromiumSandbox: true,
        ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
        timeout: 15000,
      })
      const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
      report.device = gpu.auxAttributes.glRenderer
      report.driver = gpu.devices.map(({ deviceString, driverVersion }) => ({
        deviceString,
        driverVersion,
      }))
      report.chrome = browser.version()
      assert(
        report.device?.includes(machine.gpu) && !/swiftshader|llvmpipe|software/i.test(report.device),
      )
      const page = await browser.newPage({ viewport: { width: 2000, height: 1600 } })
      page.on('pageerror', (e) => report.errors.push(e.message.slice(0, 1000)))
      page.on('console', (m) => {
        if (m.type() === 'error') report.errors.push(m.text().slice(0, 1000))
        else if (m.type() === 'warning' && report.warnings.length < 5)
          report.warnings.push(m.text().slice(0, 400))
        else if (m.type() === 'log') console.log(m.text().slice(0, 500))
      })
      await page.route('http://127.0.0.1:5194/**', (r) =>
        r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><canvas></canvas>' }),
      )
      await page.goto('http://127.0.0.1:5194/')
      await page.addScriptTag({ content: code })
      const { changes, ...result } = await page.evaluate((options) => globalThis.measure(options), {
        api,
        index: names.indexOf(name),
        still,
        clip,
      })
      Object.assign(report, result)
      assert.equal(report.elapsedMs.length, clip.count)
      assert.equal(report.resources.presents, clip.count)
      assert(report.adapter && !report.adapter.isFallbackAdapter)
      const raw = gzipSync(JSON.stringify(changes))
      report.changeTrace = digest(raw)
      writeFileSync(join(dir, stem + '.changes.json.gz'), raw, { flag: 'wx' })
      assert.deepEqual(report.errors, [])
      report.p95Ms = report.elapsedMs.toSorted((a, b) => a - b)[Math.ceil(clip.count * 0.95) - 1]
      console.log(stem, 'prepare', report.prepareS, 'p95', report.p95Ms, 'peak', report.resources.peak)
    })
  } catch (e) {
    report.failure = String(e.stack ?? e).slice(0, 2800)
    throw e
  } finally {
    if (browser) await browser.close()
    report.durationMs = performance.now() - started
    writeFileSync(join(dir, stem + '.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
    console.log(stem, report.device, report.durationMs.toFixed(0), report.errors.slice(0, 2))
  }
})
