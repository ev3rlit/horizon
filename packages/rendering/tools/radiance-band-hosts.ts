/** Open the real Vite entry points on loopback and replay the same field edits. */
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { PNG } from 'pngjs'
import { createServer } from 'vite'
import { chromium, type Browser } from 'playwright'
import { withGpuLock } from './gpu-guard'

const reverse = process.env.RADIANCE_TRIAL === '2'
async function replay(browser: Browser, editor: boolean) {
  const server = await createServer({
    configFile: editor ? 'packages/editor/vite.config.ts' : 'examples/rendering/demos/vite.config.ts',
    server: { host: '127.0.0.1', port: 0, strictPort: false, open: false },
    optimizeDeps: { entries: [editor ? 'index.html' : 'rendering/radiance-band/index.html'] },
    logLevel: 'error',
  })
  try {
    await server.listen()
    const url = server.resolvedUrls?.local[0]
    if (!url) throw Error('Vite host unavailable')
    for (const api of reverse ? ['webgl2', 'webgpu'] : ['webgpu', 'webgl2']) {
      const page = await browser.newPage({
        viewport: { width: 1920, height: 1080 },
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
        let revision = 0
        const check = async (expected: number[]) => {
          await page.locator(`.band-lab[data-revision="${++revision}"]`).waitFor({ timeout: 30000 })
          const values = (await page.locator('.band-lab output').allTextContents()).map(Number)
          assert.deepEqual(values, expected)
        }
        const click = async (button: string, expected: number[]) => {
          await page.locator(`[data-control="${button}"]`).click()
          await check(expected)
        }
        const first = [10, 0, 5, 3.7614, 10],
          other = [0, 10, 5, 3.7614, 0],
          off = [0, 0, 0, 0, 0]
        // Verify the composited bars independently of the DOM readouts.
        const bar = async () => {
          const canvas = page.locator('.band-lab canvas')
          const { data, width, height } = PNG.sync.read(await canvas.screenshot())
          const middle = Math.floor(height / 2) * width
          const brightness = (column: number) => {
            const index = (middle + Math.floor(((column + 0.5) * width) / 5)) * 4
            return data[index] + data[index + 1] + data[index + 2]
          }
          return [brightness(0), brightness(1), brightness(4)]
        }
        await check(first)
        const initial = await bar()
        assert(initial[0] > initial[1] + 100 && initial[2] > initial[1] + 100)
        for (let i = 0; i < 20; i++) {
          await click('swap', other)
          if (!i) {
            const next = await bar()
            assert(next[0] + 100 < next[1] && next[2] + 100 < initial[2])
          }
          await click('restore', first)
        }
        await click('block', off)
        await click('block', first)
        await click('blackout', off)
        await click('restore', first)
        assert.deepEqual(await bar(), initial)
        assert.deepEqual(errors, [])
        console.log(
          JSON.stringify({
            host: editor ? 'editor' : 'standalone',
            api,
            revision,
            initial,
            browser: browser.version(),
          }),
        )
      } catch (e) {
        console.error({
          editor,
          api,
          errors,
          body: (await page.locator('body').innerText()).slice(0, 500),
        })
        throw e
      } finally {
        await page.close()
      }
    }
  } finally {
    await server.close()
  }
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
    await replay(browser, reverse)
    await replay(browser, !reverse)
  } finally {
    await browser.close()
  }
})
