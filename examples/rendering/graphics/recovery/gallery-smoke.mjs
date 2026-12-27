// Open the saved file without a server, GPU, cookies or network access.
// This checks the inspection UI and is not a rendering performance sample.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { exclusive } from '../guard.ts'

const file = pathToFileURL(resolve('docs/features/graphics/v1/measurements/recovery/index.html'))
await exclusive(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-gpu', '--disable-background-networking'],
  })
  try {
    const errors = []
    const page = await browser.newPage({ viewport: { width: 1350, height: 900 }, offline: true })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('requestfailed', (r) => errors.push(r.url()))
    page.on('request', (r) => {
      if (!r.url().startsWith('file:')) errors.push(r.url())
    })
    await page.goto(file.href)
    const api = page.locator('#api'),
      scene = page.locator('#scene')
    const left = page.locator('article').first()
    const image = left.locator('img')
    const ready = () =>
      page.evaluate(async () => {
        const panels = [...document.querySelectorAll('article')]
        await Promise.all(panels.map((p) => p.querySelector('img').decode()))
        return panels.every((p) => {
          const im = p.querySelector('img')
          return (
            im.naturalWidth > 0 &&
            im.src === p.querySelector('a').href &&
            p.querySelector('.detail').style.backgroundImage.includes(im.src) &&
            p.querySelector('span').textContent.includes('RGB')
          )
        })
      })
    let count = 0
    for (const [driver, n] of [
      ['webgl2', 19],
      ['webgpu', 10],
    ]) {
      await api.selectOption(driver)
      assert.equal(await scene.locator('option').count(), n)
      for (let i = 0; i < n; i++) {
        await scene.selectOption({ index: i })
        assert(await ready())
        assert((await page.locator('#note').innerText()).length > 0)
        const initial = await page.locator('#position').innerText()
        await image.press('ArrowRight')
        assert.notEqual(await page.locator('#position').innerText(), initial)
        await page.locator('#reset').click()
        assert.equal(await page.locator('#position').innerText(), initial)
        const select = left.locator('select')
        await select.selectOption({ index: 0 })
        assert(await ready())
        count++
      }
    }
    await api.selectOption('webgl2')
    for (const [width, height] of [
      [1350, 900],
      [390, 844],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height })
      assert(await ready())
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await image.click({ position: { x: 1, y: 1 } })
      assert.notEqual(await page.locator('#position').innerText(), '(665, 416)')
      await page.locator('#reset').click()
      assert.equal(await page.locator('#position').innerText(), '(665, 416)')
      if (process.env.GRAPHICS_PREVIEW)
        await page.screenshot({
          path: resolve(process.env.GRAPHICS_PREVIEW, 'gallery-' + width + '.png'),
          fullPage: true,
        })
    }
    assert.deepEqual(errors, [])
    console.log(count, 'comparisons, 3 viewport widths, no remote requests')
  } finally {
    await browser.close()
  }
})
