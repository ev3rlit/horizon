// One new Chrome process and empty execution caches per trial, under the shared system GPU lock.
import { liveProgram, comparisonInputs } from './native-live-source.mjs'
import { unpack } from './native-live-score.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { platform, release, arch, cpus, totalmem } from 'node:os'
import { digest, read } from './metrics.mjs'
import { whenAvailable } from './trace-lock.mjs'
import { within } from '../gpu-guard.ts'

const [dir, modes, apis = 'webgpu,webgl2', views = '1,2,3', runs = '0,1,2,3', variants = 'base'] =
  process.argv.slice(2)
const flags = process.argv.slice(8)
const resume = flags.includes('--resume')
const archive = flags.find((f) => f.startsWith('--archive='))?.slice('--archive='.length)
const pin = flags.find((f) => f.startsWith('--pin='))?.slice('--pin='.length)
assert(!(pin && archive))
if (archive) assert(/^(A|B[1-6])$/.test(archive))
for (const flag of flags)
  assert(flag === '--resume' || flag === '--archive=' + archive || flag === '--pin=' + pin)
const grids = read('native').views
const audit = modes === 'audit'
const scenarios = {
  audit: { begin: 0, count: 5, motion: true },
  fixed: { begin: 0, count: 288, motion: false },
  moving: { begin: 0, count: 288, motion: true },
  window: { begin: 177, count: 16, motion: true },
  probe: { begin: 184, count: 2, motion: true },
}
for (const mode of modes.split(','))
  assert(Object.hasOwn(scenarios, mode) && (mode !== 'audit' || (audit && variants === 'base')))
for (const variant of variants.split(','))
  assert(['base', 'visits', 'hybrid', 'direct', 'indirect', 'resolve'].includes(variant))
const jobs = []
for (const mode of modes.split(','))
  for (const api of apis.split(','))
    for (const run of runs.split(','))
      for (const variant of variants.split(','))
        for (const shot of views.split(',')) {
          assert(['webgpu', 'webgl2'].includes(api) && /^[123]$/.test(shot) && /^[0123]$/.test(run))
          assert(api === 'webgpu' || variant === 'base' || variant === 'resolve')
          const index = Number(shot) - 1
          if (mode === 'moving' && index === 2) continue
          const stem = [mode, variant, api, shot, run].join('.')
          const file = join(dir, stem + '.json')
          if (resume && existsSync(file)) {
            const prior = JSON.parse(readFileSync(file, 'utf8'))
            assert(
              !prior.failure && !prior.errors.length && prior.frames.length > 0,
              'Inspect failed trial before resuming ' + file,
            )
            assert.deepEqual(
              [prior.mode, prior.variant, prior.api, prior.index, prior.run, prior.size],
              [mode, variant, api, index, Number(run), grids[index].size],
            )
            assert.equal(prior.bundle, digest(readFileSync(join(dir, audit ? 'audit.js' : 'bundle.js'))))
            continue
          }
          assert(!existsSync(file), 'Record already exists ' + file)
          jobs.push({
            mode,
            stem,
            file,
            run: Number(run),
            options: {
              ...scenarios[mode],
              api,
              index,
              size: grids[index].size,
              variant,
              deadlineMs: 77000,
            },
          })
        }
mkdirSync(dir, { recursive: true })
const js = join(dir, audit ? 'audit.js' : 'bundle.js')
async function bundle() {
  // Recheck optional policies against the exact measuring build after the working
  // tree has moved on. Only the program sealed by an existing live report is valid.
  if (archive) {
    const evidence = resolve('docs/features/rendering/offline-path-tracing/evidence/04/live')
    const layers = unpack(join(evidence, archive + '.layers.json.gz'))
    const report = layers[(audit ? 'audit' : 'probe') + '.base.webgpu.1.0.json']
    const code = readFileSync(js, 'utf8')
    assert.equal(digest(code), report.bundle, 'Mismatched archived benchmark')
    return code
  }
  return liveProgram(audit, pin ? comparisonInputs(pin) : undefined)
}
const host = {
  platform: platform(),
  release: release(),
  arch: arch(),
  chip: cpus()[0].model,
  bytes: totalmem(),
  node: process.version,
}
let code
for (const { mode, stem, file, run, options } of jobs)
  await whenAvailable(async () => {
    if (!code) {
      code = await bundle()
      if (!existsSync(js)) writeFileSync(js, code, { flag: 'wx' })
      else assert.equal(digest(code), digest(readFileSync(js)), 'Changed benchmark bundle')
    }
    let browser
    const report = {
      host,
      ...options,
      mode,
      run,
      bundle: digest(code),
      errors: [],
      warnings: [],
      started: new Date().toISOString(),
    }
    const started = performance.now()
    try {
      await within(stem, 90000, async () => {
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
        assert(report.device && !/swiftshader|llvmpipe|software/i.test(report.device))
        const [width, height] = options.size
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
        page.on('pageerror', (e) => report.errors.push(e.message.slice(0, 1600)))
        page.on('console', (m) => {
          if (m.type() === 'error') report.errors.push(m.text().slice(0, 1600))
          if (m.type() === 'warning' && report.warnings.length < 5)
            report.warnings.push(m.text().slice(0, 500))
        })
        await page.route('http://127.0.0.1:5194/**', (r) =>
          r.fulfill({
            contentType: 'text/html',
            headers: {
              'cross-origin-opener-policy': 'same-origin',
              'cross-origin-embedder-policy': 'require-corp',
            },
            body: '<!doctype html><style>body{margin:0}canvas{display:block}</style><canvas></canvas>',
          }),
        )
        await page.goto('http://127.0.0.1:5194/')
        await page.addScriptTag({ content: code })
        Object.assign(report, await page.evaluate((options) => globalThis.measure(options), options))
        assert.deepEqual(report.errors, [])
        assert(report.frames.length > 0)
        if (audit) {
          assert.deepEqual(
            report.frames.map((f) => f.frame),
            [null, 0, 144, 184, 287],
          )
          console.log(
            stem,
            'inspected',
            report.frames.map((f) => f.layers.radiance.slice(0, 10)),
          )
          return
        }
        const ms = report.frames.map((f) => f.interval).sort((a, b) => a - b)
        const last = report.frames.at(-1)
        console.log(
          stem,
          'n',
          ms.length,
          'first',
          report.first.interval.toFixed(1),
          'p50',
          ms[Math.floor(ms.length / 2)].toFixed(1),
          'p95',
          ms[Math.ceil(0.95 * ms.length) - 1].toFixed(1),
          'GPU',
          JSON.stringify(last.gpu),
          'counters',
          last.stats.counters,
          'sha',
          report.image.sha256.slice(0, 9),
        )
      })
    } catch (error) {
      report.failure = String(error.stack ?? error).slice(0, 2800)
      console.error(stem, report.errors, report.warnings)
      throw error
    } finally {
      await browser?.close()
      report.durationMs = performance.now() - started
      writeFileSync(file, JSON.stringify(report) + '\n', { flag: 'wx' })
    }
  })
