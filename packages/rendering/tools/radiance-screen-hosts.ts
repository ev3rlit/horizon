/** Replay one FHD scene through the real editor and standalone control handlers.
 * The test-only Vite resolver replaces only the viewer's scene declaration. */
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { createServer } from 'vite'
import { chromium, type Browser } from 'playwright'
import { withGpuLock } from './gpu-guard'
import { analytic } from './radiance-film'
import { lab, pose } from '../tests/gpu/radiance-screen.entry'
import { sample, type Receipt } from '../tests/gpu/radiance-screen-hosts.entry'

const fixture = fileURLToPath(new URL('../tests/gpu/radiance-screen-hosts.entry.ts', import.meta.url))
function expected() {
  const { tiles, source, grant } = lab()
  try {
    const levels = Array.from({ length: 32 }, (_, i) => {
      const page = tiles.page([i % 8, i >> 3, 0])
      if (!page.ok) throw Error('Missing page')
      return page.value.values[0]
    })
    return [false, true].map((reverse) =>
      analytic(
        {
          ...pose(0),
          gi: false,
          levels: levels.map((_, i) => levels[reverse ? i + 7 - 2 * (i % 8) : i]),
          bounce: levels.map(() => 0),
        },
        1920,
        1080,
        [sample.y * 1920 + sample.x],
      ),
    )
  } finally {
    source.release()
    grant.revoke()
  }
}
const targets = expected()
const reverse = process.env.RADIANCE_TRIAL === '2'
function stats(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b)
  const pick = (p: number) => sorted[Math.ceil(sorted.length * p) - 1]
  return { p50: pick(0.5), p95: pick(0.95), max: pick(1) }
}
async function replay(browser: Browser, editor: boolean) {
  const server = await createServer({
    configFile: editor ? 'packages/editor/vite.config.ts' : 'examples/rendering/demos/vite.config.ts',
    server: { host: '127.0.0.1', port: 0, strictPort: false, open: false },
    optimizeDeps: { entries: [editor ? 'index.html' : 'rendering/radiance-band/index.html'] },
    logLevel: 'error',
    plugins: [
      {
        name: 'screen-host-fixture',
        enforce: 'pre',
        resolveId(id, importer) {
          if (id === './scene' && importer?.endsWith('/examples/rendering/radiance-band/viewer.ts'))
            return fixture
        },
      },
    ],
  })
  const signatures = []
  try {
    await server.listen()
    const url = server.resolvedUrls?.local[0]
    if (!url) throw Error('Vite host unavailable')
    for (const api of reverse ? ['webgl2', 'webgpu'] : ['webgpu', 'webgl2']) {
      const page = await browser.newPage({
        viewport: { width: 1960, height: 1560 },
        deviceScaleFactor: 1,
      })
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (e) => {
        if (e.type() === 'error') errors.push(e.text())
      })
      try {
        const route = editor ? '?sample=radiance-band&api=' : 'rendering/radiance-band/?api='
        await page.goto(url + route + api)
        const canvas = page.locator('.band-lab canvas')
        const rows: (Receipt & { rgb: number[]; screenshotMs: number })[] = []
        for (let i = 0; i <= 40; i++) {
          const mode = i % 2
          if (i) await page.locator('[data-control="' + (mode ? 'swap' : 'restore') + '"]').click()
          await page.locator('.band-lab[data-revision="' + (i + 1) + '"]').waitFor({ timeout: 30000 })
          const row = await canvas.evaluate(
            (el) => JSON.parse((el as HTMLCanvasElement).dataset.receipt!) as Receipt,
          )
          assert.deepEqual(row.size, [1920, 1080])
          assert.equal(row.revision, i + 1)
          assert.equal(row.cells, 131072)
          assert.equal(row.addresses, 45)
          assert(row.submission !== undefined)
          assert(row.cpuMs >= 0 && row.readbackMs >= row.cpuMs)
          const box = await canvas.boundingBox()
          assert(box && box.width === 1920 && box.height === 1080, JSON.stringify(box))
          const png = await page.screenshot({
            clip: { ...sample, x: Math.round(box.x) + sample.x, y: Math.round(box.y) + sample.y },
          })
          const screenshotMs = (await page.evaluate(() => performance.now())) - row.start
          const rgb = [...PNG.sync.read(png).data.slice(0, 3)]
          const [direct, indirect, reflected, total, display] = row.gpu
          assert(Math.abs(direct - targets[mode][0]) < 0.001)
          assert.equal(reflected, targets[mode][2])
          assert(indirect > 0)
          assert(Math.abs(row.beforeTone - total) < 0.005)
          const l = row.beforeTone / 8
          const encoded = 1.055 * ((l * (1 + l / 16)) / (1 + l)) ** (1 / 2.4) - 0.055
          assert(Math.abs(encoded - display) < 1 / 255)
          assert(Math.abs(direct + indirect + reflected - total) < 1e-6)
          assert(
            rgb.every((channel) => Math.abs(channel - display * 255) <= 2),
            JSON.stringify({ rgb, display, box, row }),
          )
          if (i) {
            assert.equal(row.frame, rows[i - 1].frame + 1)
            assert(row.submission > rows[i - 1].submission!)
            assert.equal(row.bytes, 32)
            assert.notEqual(direct, rows[i - 1].gpu[0])
            assert.equal(indirect, rows[0].gpu[1])
            assert(Math.abs(rgb[0] - rows[i - 1].rgb[0]) > 32)
          }
          if (i >= 2) {
            assert.deepEqual(row.gpu, rows[mode].gpu)
            assert.deepEqual(rgb, rows[mode].rgb)
          }
          rows.push({ ...row, rgb, screenshotMs })
        }
        assert.deepEqual(errors, [])
        const summary = [1, 0].map((mode) => {
          const subset = rows.filter((_, i) => i > 0 && i % 2 === mode)
          return {
            action: mode ? 'swap' : 'restore',
            count: subset.length,
            inputToSubmit: stats(subset.map((r) => r.cpuMs)),
            inputToRead: stats(subset.map((r) => r.readbackMs)),
            inputToScreenshot: stats(subset.map((r) => r.screenshotMs)),
          }
        })
        signatures.push(rows.map(({ gpu, rgb }) => ({ gpu, rgb })))
        console.log(
          JSON.stringify({
            host: editor ? 'editor' : 'standalone',
            api,
            browser: browser.version(),
            sample,
            summary,
            rows,
          }),
        )
      } catch (error) {
        console.error({
          editor,
          api,
          errors,
          body: (await page.locator('body').innerText()).slice(0, 400),
        })
        throw error
      } finally {
        await page.close()
      }
    }
  } finally {
    await server.close()
  }
  return signatures
}
await withGpuLock(async () => {
  const browser = await chromium.launch({
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : existsSync(chromium.executablePath())
        ? {}
        : { channel: 'chrome' }),
  })
  try {
    const first = await replay(browser, reverse)
    assert.deepEqual(await replay(browser, !reverse), first)
  } finally {
    await browser.close()
  }
})
