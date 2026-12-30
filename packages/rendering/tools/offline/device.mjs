// One guarded real-device job per process, including cold compilation and readback.
import { build } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { digest, names } from './metrics.mjs'
import { withGpuLock, within } from '../gpu-guard.ts'
import { captureFrame, freezeFrame } from '@everlight/rendering/offline'
import { roomFrame } from '../../../../examples/rendering/demos/reference/offline.ts'
const [dir, api, name, mode = 'observe', id = '0', extra = ''] = process.argv.slice(2)
assert(
  ['webgl2', 'webgpu'].includes(api) &&
    names.includes(name) &&
    /^[a-z]+$/.test(mode) &&
    /^[-a-z0-9]+$/i.test(id),
)
const stem = [api, name, mode, id].join('.')
const paths = JSON.parse(readFileSync('tsconfig.json', 'utf8')).compilerOptions.paths
const entry = join(dirname(fileURLToPath(import.meta.url)), 'device-entry.mjs')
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
const room =
  name === 'room'
    ? JSON.stringify(captureFrame(freezeFrame(roomFrame('red'), { time: 0, diffuse: true })), (_, v) =>
        ArrayBuffer.isView(v)
          ? {
              array: v.constructor.name,
              bytes: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64'),
            }
          : v,
      )
    : undefined
const report = {
  api,
  name,
  mode,
  id,
  host: process.version,
  errors: [],
  warnings: [],
  buffers: {},
  extra,
}
mkdirSync(dir, { recursive: true })
await withGpuLock(async () => {
  let browser
  const started = performance.now()
  try {
    await within(stem, 90000, async () => {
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
      assert(report.device && !/swiftshader|llvmpipe|software/i.test(report.device))
      const page = await browser.newPage({ viewport: { width: 2000, height: 1600 } })
      page.on('pageerror', (e) => report.errors.push(e.message.slice(0, 1000)))
      page.on('console', (m) => {
        if (m.type() === 'error') report.errors.push(m.text().slice(0, 1000))
        else if (m.type() === 'warning' && report.warnings.length < 5)
          report.warnings.push(m.text().slice(0, 400))
        else if (m.type() === 'log') console.log(m.text().slice(0, 500))
      })
      const cache = new Map()
      await page.exposeFunction('record', async (key, bytes, last) => {
        assert(/^[a-z0-9.]+$/i.test(key))
        const list = cache.get(key) ?? []
        list.push(Buffer.from(bytes, 'base64'))
        if (last) {
          const buffer = Buffer.concat(list)
          report.buffers[key] = { bytes: buffer.length, sha256: digest(buffer) }
          writeFileSync(join(dir, stem + '.' + key), buffer)
          cache.delete(key)
        } else cache.set(key, list)
      })
      await page.route('http://127.0.0.1:5194/**', (r) =>
        r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><canvas></canvas>' }),
      )
      await page.goto('http://127.0.0.1:5194/')
      await page.addScriptTag({ content: code })
      Object.assign(
        report,
        await page.evaluate((o) => globalThis.runDevice(o), {
          api,
          name,
          mode,
          index: names.indexOf(name),
          extra,
          room,
        }),
      )
      assert.equal(cache.size, 0)
      assert.deepEqual(report.errors, [])
    })
  } catch (e) {
    report.failure = String(e.stack ?? e).slice(0, 2800)
    throw e
  } finally {
    if (browser) await browser.close()
    report.elapsedMs = performance.now() - started
    writeFileSync(join(dir, stem + '.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(stem, report.device, report.elapsedMs.toFixed(0), report.errors.slice(0, 2))
  }
})
