// Run against the local example with node --import tsx capture.mjs.
import { chromium } from 'playwright'
import { withGpuLock } from '../../../packages/rendering/tools/gpu-guard.ts'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const [api = 'webgpu', output = 'artifacts/spatial-fui-check', base = 'http://127.0.0.1:5187/'] =
  process.argv.slice(2)
const url = new URL(base)
url.searchParams.set('api', api)
url.searchParams.set('still', '1')
if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw Error('Use the local example server')
mkdirSync(output, { recursive: true })
const software = process.env.FUI_SOFTWARE === '1'
const capture = async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    chromiumSandbox: true,
    args: software
      ? [
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
          ...(api === 'webgpu' ? ['--use-webgpu-adapter=swiftshader', '--enable-unsafe-webgpu'] : []),
        ]
      : [],
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  })
  try {
    const errors = []
    const page = await browser.newPage({ viewport: { width: 805, height: 981 } })
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 1300))
    })
    page.on('pageerror', (err) => errors.push(err.message))
    await page.goto(url.href)
    await page.waitForFunction(
      () => document.querySelector('canvas')?.dataset.frame || document.querySelector('[role="alert"]'),
      null,
      { timeout: 20000 },
    )
    const el = page.locator('canvas')
    const check = async () => {
      const error = await page.locator('[role="alert"]').allTextContents()
      assert.deepEqual([...error, ...errors], [])
    }
    await check()
    const backend = await el.getAttribute('data-api')
    console.log(
      backend,
      browser.version(),
      await page.evaluate(
        async (api) =>
          api === 'webgpu'
            ? (await navigator.gpu.requestAdapter())?.info?.architecture
            : (() => {
                const g = document.querySelector('canvas').getContext('webgl2')
                return g.getParameter(
                  g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL,
                )
              })(),
        api,
      ),
    )
    assert.equal(backend, api)
    for (const [i, [width, height]] of [
      [805, 981],
      [817, 1044],
      [816, 1172],
    ].entries()) {
      await page.setViewportSize({ width, height })
      await page.keyboard.press(String(i + 1))
      await page.waitForFunction(
        ([view, w, h]) => {
          const c = document.querySelector('canvas')
          return c.dataset.view === view && c.width === w && c.height === h
        },
        [String(i + 1), width, height],
        { timeout: 20000 },
      )
      await page.waitForTimeout(software ? 1600 : 380)
      await check()
      const pixels = await page.screenshot({ path: resolve(output, api + '-' + (i + 1) + '.png') })
      assert(pixels.length > 100000, 'Frame is missing scene detail')
    }
    const crop = () => page.screenshot({ clip: { x: 287, y: 369, width: 323, height: 452 } })
    const original = await crop()
    await el.dblclick({ position: { x: 426, y: 551 } })
    await page.getByRole('slider', { name: /선 밀도/ }).focus()
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => document.querySelector('canvas').dataset.revision.endsWith(',11,1'))
    await page.waitForTimeout(software ? 1600 : 350)
    const changed = await crop()
    assert(!original.equals(changed), 'Changing density should redraw the foil')
    await page.getByRole('button', { name: '원복' }).click()
    await page.waitForFunction(() => document.querySelector('canvas').dataset.revision.endsWith(',10,1'))
    await page.waitForTimeout(software ? 1600 : 350)
    assert(original.equals(await crop()), 'Restoring density must reproduce the original pixels')
    await page.keyboard.press('Escape')
    await page.mouse.move(250, 450)
    const start = await el.getAttribute('data-revision')
    await page.mouse.down()
    await page.mouse.move(320, 530, { steps: 5 })
    await page.mouse.up()
    await page.mouse.wheel(0, -120)
    await page.waitForFunction(
      (start) => document.querySelector('canvas').dataset.revision !== start,
      start,
    )
    await page.keyboard.press('Space')
    await page.waitForFunction(() => document.querySelector('.telemetry span').textContent !== '000')
    await check()
    assert.notEqual(await page.locator('.telemetry span').textContent(), '000')
    console.log('3 captures, motion, camera, edit OK')
  } finally {
    await browser.close()
  }
}
if (software) await capture()
else await withGpuLock(capture)
