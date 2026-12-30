// One guarded, resumable shot per process. No software adapter or raster fallback.
import { build } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync, statfsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mountTraceStore } from './trace-store.mjs'
import { whenAvailable } from './trace-lock.mjs'
import { within } from '../gpu-guard.ts'
import { digest, read } from './metrics.mjs'

const [
  dir,
  api,
  shot,
  mode = 'check',
  resolution = '32x20',
  samples = '1',
  from = '-1',
  length = '1',
  zone = 'all',
  seed = 'all',
] = process.argv.slice(2)
const i = ['structure', 'desert', 'detail', 'room', 'closed'].indexOf(shot)
const size =
  resolution === 'original'
    ? i >= 3
      ? [128, 72]
      : read('shots').views[i].size
    : resolution.split('x').map(Number)
const [width, height] = size,
  spp = Number(samples),
  start = Number(from),
  count = Number(length)
assert(/^[a-z]+$/.test(zone) && /^(all|[0-9]+)$/.test(seed))
assert(
  i >= 0 &&
    ['webgpu', 'webgl2'].includes(api) &&
    [
      'live',
      'runtime',
      'print',
      'metrics',
      'check',
      'partition',
      'export',
      'room',
      'flicker',
      'shutter',
      'contract',
    ].includes(mode),
)
assert(
  size.length === 2 &&
    [width, height, count, spp].every((x) => Number.isSafeInteger(x) && x > 0) &&
    Number.isInteger(start) &&
    start >= -1 &&
    start + count <= 288,
)
if (mode === 'room')
  assert(
    shot === 'room' &&
      resolution === 'original' &&
      spp === 256 &&
      ['all', 'red', 'white', 'closed'].includes(zone) &&
      start === -1 &&
      count === 1 &&
      seed === 'all',
  )
if (mode === 'partition')
  assert(
    i < 3 && resolution === 'original' && count === 1 && spp === 1 && seed === 'all' && zone === 'all',
  )
if (mode === 'contract')
  assert(
    i < 3 && width <= 128 && height <= 128 && count === 1 && start >= 0 && start < 287 && spp === 64,
  )
if (mode === 'shutter') assert(i < 3 && count === 1 && start === -1)
if (mode === 'runtime') assert(i < 2 && start >= 0 && spp === 1 && zone === 'all' && seed === 'all')
assert(mode !== 'live' || (start >= 0 && spp === 1))
if (!['check', 'contract', 'room'].includes(mode)) {
  assert(
    Math.min(width, height) >= 1080 && Math.max(width, height) >= 1920,
    'Native FHD or higher is required',
  )
}
const { regions, measure, flicker } = ['metrics', 'flicker'].includes(mode)
  ? await import('./trace-metrics.mjs')
  : {}
const areas =
  mode === 'metrics' || mode === 'flicker'
    ? regions().filter((r) => r.name === shot && (zone === 'all' || r.zone === zone))
    : [null]
assert(areas.length)
if (mode === 'flicker') assert(areas.length === 1 && start === 0 && count === 64 && spp === 1)
const temporal = mode === 'flicker' ? flicker(shot, zone) : null
if (temporal || mode === 'metrics') assert.equal(resolution, 'original')
const seeds = mode === 'metrics' ? (seed === 'all' ? read('criteria').seeds : [+seed]) : [1306]
const paths = JSON.parse(readFileSync('tsconfig.json', 'utf8')).compilerOptions.paths
const entry = fileURLToPath(new URL('trace-entry.mjs', import.meta.url))
mkdirSync(dir, { recursive: true })
const options = { api, shot, mode, size, start, count, spp, zone, regions: areas, seeds }
const stem = [api, shot, mode, width, height, spp, start, count, zone, ...seeds].join('.')
const report = { options, results: [], warnings: [], errors: [] }
const output = join(dir, stem)
const frames = join(dir, [api, shot, resolution, mode].join('.'))
if (mode === 'runtime') mkdirSync(frames, { recursive: true })
const publish = () => writeFileSync(output + '.json', JSON.stringify(report, null, 2) + '\n')
const exporter =
  mode === 'export' ? await import('../../../../examples/rendering/spatial-scan/gpu-export.mjs') : null
if (exporter) {
  const space = statfsSync(dir)
  const needed = width * height * 55 * count
  assert(
    space.bsize * space.bavail > needed + 2 ** 30,
    'Insufficient space for ' + needed + ' bytes and reserve',
  )
  while (
    options.count > 0 &&
    (await exporter.hasFrame(dir, { api, shot, width, height, spp, frame: options.start }))
  ) {
    options.start++
    options.count--
  }
  if (!options.count) {
    console.log('Verified existing range')
    process.exit(0)
  }
}
// A single WebGL 2 submission accumulates one sample. Give each expensive
// region its own device lease and deadline, with the same sample addresses.
// Keep one report, and do not continue after a failed or incomplete region.
const slices =
  mode === 'metrics' && api === 'webgl2' && spp === 256 ? areas.map((area) => [area]) : [areas]
for (const slice of slices) await capture(slice)

function capture(slice) {
  const offset = report.results.length
  return whenAvailable(async () => {
    let browser, storage
    try {
      await within(stem, 90000, async () => {
        const [program] = await build({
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
          build: { target: 'esnext', write: false, lib: { entry, formats: ['iife'], name: 'Trace' } },
        })
        const code = program.output[0].code
        const bundle = digest(code)
        if (offset) assert.equal(bundle, report.bundle, 'Bundle changed during regional measurements')
        report.bundle = bundle
        browser = await chromium.launch({
          channel: 'chrome',
          chromiumSandbox: true,
          ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
          timeout: 15000,
        })
        const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
        if (offset) {
          assert.equal(gpu.auxAttributes.glRenderer, report.adapter)
          assert.equal(browser.version(), report.chrome)
        }
        report.adapter = gpu.auxAttributes.glRenderer
        report.chrome = browser.version()
        assert(report.adapter && !/swiftshader|llvmpipe|software/i.test(report.adapter))
        const page = await browser.newPage()
        page.on('pageerror', (e) => report.errors.push(String(e)))
        page.on('console', (m) => {
          if (m.type() === 'error') report.errors.push(m.text().slice(0, 1000))
          if (m.type() === 'warning' && report.warnings.length < 3)
            report.warnings.push(m.text().slice(0, 500))
        })
        const packet = {}
        let chunks = []
        await page.exposeFunction('record', (id, b64, last) => {
          chunks.push(Buffer.from(b64, 'base64'))
          if (last) {
            const data = Buffer.concat(chunks)
            chunks = []
            const type =
              id === 'rgb' || id === 'noisy' ? Uint8Array : id === 'counts' ? Uint32Array : Float32Array
            packet[id] = new type(data.buffer, data.byteOffset, data.length / type.BYTES_PER_ELEMENT)
          }
        })
        await page.exposeFunction('receipt', async (row) => {
          assert.equal(report.errors.length, 0, report.errors.join(' '))
          if (exporter) {
            await exporter.saveFrame(dir, row, packet)
            storage.complete(row.key, row.spp)
          } else if (mode === 'metrics')
            row.metrics = measure({
              name: shot,
              zone: row.zone,
              seed: row.seed,
              spp,
              raw: packet.raw,
              restored: packet.filtered,
            })
          else if (temporal) {
            temporal.push(row.frame, packet.spatial, packet.temporal)
            if (row.frame === 63) report.flicker = temporal.result()
          } else if (mode === 'runtime') {
            assert.equal(row.frame, start + report.results.length)
            assert.equal(row.spp, 1)
            assert.equal(row.paths, width * height)
            const base = join(frames, String(row.frame).padStart(4, '0'))
            for (const [suffix, data] of [
              ['rgb', packet.rgb],
              ['raw', packet.noisy],
            ]) {
              assert.equal(data.length, width * height * 3)
              assert.equal(digest(data), row[suffix])
              writeFileSync(base + '.' + suffix, data)
            }
          } else if (packet.rgb) writeFileSync(output + '.rgb', packet.rgb)
          for (const k of Object.keys(packet)) delete packet[k]
          report.results.push(row)
          publish()
          console.log(
            shot,
            api,
            row.frame,
            row.zone || '',
            row.seed,
            row.spp,
            'spp',
            Math.round(row.elapsed),
            'ms',
            row.hit,
            row.mean.map((x) => x.toFixed(4)),
            row.stats.accepted,
            row.cpuDifference ?? '',
            row.spatialDifference ?? '',
          )
        })
        await page.route('http://127.0.0.1:5194/**', (r) =>
          r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html>' }),
        )
        if (exporter) storage = await mountTraceStore(page, dir)
        await page.goto('http://127.0.0.1:5194/')
        await page.addScriptTag({ content: code })
        const partial = await page.evaluate((o) => window.traceJob(o), { ...options, regions: slice })
        if (mode === 'runtime' && partial?.nextFrame) {
          assert.deepEqual(report.errors, [])
          assert.equal(partial.nextFrame, start + report.results.length)
          report.nextFrame = partial.nextFrame
          return
        }
        if (partial?.checkpoint?.paused) {
          report.checkpoint = partial.checkpoint
          console.log('Paused with verified tiles', partial.checkpoint)
          return
        }
        assert.deepEqual(report.errors, [])
        assert.equal(
          report.results.length - offset,
          mode === 'partition'
            ? 4
            : mode === 'room'
              ? zone === 'all'
                ? 24
                : 8
              : mode === 'shutter'
                ? 3
                : options.count * slice.length * seeds.length,
        )
      })
    } catch (e) {
      report.failure = String(e.stack ?? e).slice(0, 3000)
      throw e
    } finally {
      storage?.dispose()
      if (browser) await browser.close()
      publish()
      console.log(report.adapter, report.errors.slice(0, 2))
    }
  })
}
