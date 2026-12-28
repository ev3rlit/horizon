import assert from 'node:assert/strict'
import { join } from 'node:path'
import { renderPage, startBrowser, output } from './test-browser.mjs'

const browser = await startBrowser()
try {
  for (const api of ['webgpu', 'webgl2']) {
    const { page, check, hardware } = await renderPage(browser, api, 1080, '&paused=1&time=1.875')
    console.log(api, hardware.renderer)
    await page.addStyleTag({ content: '.hud,#stick{display:none!important}' })
    const settle = async (key) => {
      const previous = await page.evaluate(() => +document.body.dataset.frames)
      await page.keyboard.press(key)
      await page.waitForFunction(
        (f) => +document.body.dataset.frames > f && document.body.dataset.settled === '1',
        previous,
      )
    }
    for (const view of [6, 3, 1]) {
      await settle(String(view))
      const stats = () =>
        page.evaluate(() => {
          const { view, pose, time, candidates } = window.framesForTest.at(-1)
          return { view, pose, time, candidates }
        })
      const sample = await stats()
      assert.equal(sample.view, view)
      const capture = (tag) =>
        page.screenshot({ path: join(output, api + '-' + view + '-' + tag + '.png') })
      const lit = await capture('lit')
      await settle('l')
      assert.equal(await page.locator('#sunlight').getAttribute('aria-pressed'), 'false')
      assert.deepEqual(await stats(), sample)
      assert.ok(!lit.equals(await capture('base')))
      await settle('l')
      assert.deepEqual(await stats(), sample)
      assert.ok(lit.equals(await page.screenshot()), 'Restore the exact light at the same instant')
      console.log(api, view, 'toggle and restore OK')
    }
    await page.keyboard.press('Space')
    await page.waitForFunction(() => +document.body.dataset.time > 2.1)
    await check()
    await page.close()
  }
} finally {
  await browser.close()
}
