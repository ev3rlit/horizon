import { readFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { sha } from '../scripts/sequence/store.mjs'
const dir = process.env.OUT ?? 'artifacts/mountain-study'
const file = pathToFileURL(resolve(dir, 'index.html')).href
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
const outputs = dir + '/checks'
await mkdir(outputs, { recursive: true })
try {
  for (const [width, height] of [
    [1440, 998],
    [390, 846],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    const errors = [],
      external = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text().slice(0, 260))
    })
    await page.route(/^https?:/, (route) => {
      external.push(route.request().url())
      return route.abort()
    })
    await page.goto(file)
    await page.evaluate(() => Promise.all(Array.from(document.images, (image) => image.decode())))
    const check = async () => {
      const result = await page.evaluate(() => ({
        rows: document.querySelectorAll('#stats tr').length,
        delta: document.documentElement.scrollWidth - innerWidth,
        maps: document.querySelector('#result').naturalWidth,
        stage: document.querySelector('#left').naturalWidth,
        right: document.querySelector('#right').naturalWidth,
      }))
      assert.deepEqual(result, { rows: 8, delta: 0, maps: 513, stage: 1680, right: 1680 })
    }
    await check()
    await page.screenshot({ path: outputs + '/' + width + '.png', fullPage: true })
    await page.locator('#split').press('Home')
    assert.equal(await page.locator('#leftTag').isVisible(), false)
    await page.locator('#split').press('End')
    assert.equal(await page.locator('#rightTag').isVisible(), false)
    await page.locator('#reset').click()
    assert.equal(await page.locator('#split').inputValue(), '50')
    await page.locator('#candidate').selectOption('variant2')
    await page.locator('#view').selectOption('channel')
    await page.getByRole('button', { name: '재질 분포' }).click()
    assert.equal(await page.locator('#legend i').count(), 4)
    assert.equal(await page.locator('#world').inputValue(), 'variant2')
    await page.locator('#world').selectOption('survey')
    await page.locator('#water').check()
    assert.equal(await page.locator('#world').inputValue(), 'survey')
    await page.locator('#world').selectOption('variant2')
    await page.locator('#site').selectOption('basin')
    await page.evaluate(() => Promise.all(Array.from(document.images, (image) => image.decode())))
    assert.match(await page.locator('#right').getAttribute('alt'), /369223/)
    assert.match(await page.locator('#caption').textContent(), /basin/)
    assert.equal(await page.locator('#compare').inputValue(), 'variant2')
    await check()
    await page.screenshot({ path: outputs + '/' + width + '-layers.png', fullPage: true })
    if (width > 400) {
      await page.evaluate(async () => {
        for (const key of Object.keys(images)) {
          const image = new Image()
          image.src = images[key]
          await image.decode()
          if (image.naturalWidth !== 1680 || image.naturalHeight !== 700) throw Error(key)
        }
        for (const key of Object.keys(maps)) {
          const image = new Image()
          image.src = maps[key]
          await image.decode()
          if (image.naturalWidth !== 513 || image.naturalHeight !== 513) throw Error(key)
        }
      })
      for (const [button, source] of [
        ['getWorld', dir + '/worlds/variant2.json'],
        ['getStats', dir + '/measurements.json'],
        ['getCsv', 'docs/references/black-check.csv'],
      ]) {
        const event = page.waitForEvent('download')
        await page.locator('#' + button).click()
        const dl = await event
        assert.equal(sha(await readFile(await dl.path())), sha(await readFile(source)))
      }
    }
    assert.deepEqual(external, [])
    assert.deepEqual(errors, [])
    console.log('Offline', width, 'px · images, wipe, selectors, tables, no external requests')
    await page.close()
  }
} finally {
  await browser.close()
}
