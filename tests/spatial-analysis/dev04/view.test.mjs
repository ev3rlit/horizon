import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (req.url().startsWith('http')) errors.push('network')
  })
  await page.setViewportSize({ width: 1240, height: 965 })
  await page.goto(pathToFileURL('docs/features/spatial-analysis/evidence-04/comparison.html').href)
  const count = await page.locator('#cards article').count()
  assert.equal(count, 3)
  const check = async () => {
    const sizes = await page.locator('article img').evaluateAll((imgs) =>
      Promise.all(
        imgs.map(async (img) => {
          await img.decode()
          return img.naturalWidth
        }),
      ),
    )
    assert.deepEqual(sizes, [128, 128, 128])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await check()
  await page.screenshot({ path: 'artifacts/spatial-dev04/wood.png', fullPage: true })
  for (const width of [1240, 390]) {
    await page.setViewportSize({ width, height: 920 })
    for (let i = 0; i < 6; i++) {
      await page.locator('#materials button').nth(i).click()
      for (let j = 0; j < 3; j++) {
        await page.locator('#lighting button').nth(j).click()
        await check()
        assert.equal(await page.locator('[aria-pressed=true]').count(), 2)
      }
    }
  }
  assert.deepEqual(errors, [])
  console.log('Offline, 36 viewport/asset/view combinations passed', browser.version())
} finally {
  await browser.close()
}
