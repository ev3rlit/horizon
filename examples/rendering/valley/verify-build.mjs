// Render the production bundle in an isolated origin without a dev server.
import { chromium } from 'playwright'
import { resolve, sep } from 'node:path'
import assert from 'node:assert/strict'
const root = resolve('artifacts/demos')
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
let failures = 0
try {
  for (const api of ['webgpu', 'webgl2'])
    for (const height of [1080, 2160])
      for (const id of ['valley', 'D01', 'D07', 'D08', 'D20']) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        try {
          await page.route('**/*', (route) => {
            const url = new URL(route.request().url())
            const path = resolve(
              root,
              '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''),
            )
            if (url.origin !== 'http://localhost' || !path.startsWith(root + sep)) return route.abort()
            return route.fulfill({ path }).catch(() => route.abort())
          })
          const valley = id === 'valley'
          await page.goto(
            'http://localhost/rendering/' +
              (valley ? 'valley/?route=A' : 'demos/?far=1&d=' + id) +
              '&api=' +
              api +
              '&h=' +
              height +
              '&profile=1',
          )
          await page.waitForFunction(
            (v) =>
              v
                ? document.querySelector('canvas')?.dataset.step === '0'
                : document.body.dataset.error || Number(document.body.dataset.frames) >= 2,
            valley,
            { timeout: 60000 },
          )
          const result = await page.evaluate(() => ({
            size: [document.querySelector('canvas')?.width, document.querySelector('canvas')?.height],
            id: document.body.dataset.demo,
            error: document.body.dataset.error,
            info: document.querySelector('output')?.value?.slice(0, 160),
          }))
          assert.equal(result.error, undefined)
          assert.deepEqual(result.size, [(height * 16) / 9, height])
          if (!valley) assert.equal(result.id, id)
          assert.deepEqual(errors, [])
          console.log(JSON.stringify({ api, ...result, id }))
        } catch (e) {
          failures++
          console.log(
            JSON.stringify({
              api,
              id,
              height,
              errors,
              error: String(e),
              text: (await page.locator('body').innerText()).slice(0, 320),
            }),
          )
        } finally {
          await page.close()
        }
      }
} finally {
  await browser.close()
}
assert.equal(failures, 0)
