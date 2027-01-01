import { chromium } from 'playwright'
import { pathToFileURL, fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const file = pathToFileURL('docs/features/spatial-analysis/evidence-reconstruction/comparison.html')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ offline: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  await page.goto(file.href)
  assert.equal(await page.locator('section').count(), 6)
  for (const link of await page.locator('a').all()) {
    const url = await link.evaluate((x) => x.href)
    assert.equal(JSON.parse(readFileSync(fileURLToPath(url))).bundle.kind, 'material.bundle')
  }
  for (const width of [1290, 390]) {
    await page.setViewportSize({ width, height: 920 })
    for (let i = 0; i < 7; i++) {
      await page.locator('button').nth(i).click()
      assert.equal(await page.locator('button[aria-pressed=true]').count(), 1)
      const count = await page.evaluate(async () => {
        await Promise.all(Array.from(document.images, (img) => img.decode()))
        return Array.from(document.images).filter(
          (x) => x.naturalWidth === 128 && x.naturalHeight === 128,
        ).length
      })
      assert.equal(count, 18)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
  }
  assert.deepEqual(errors, [])
  console.log('2 viewports × 7 views × 18 procedural images, offline, no page errors')
} finally {
  await browser.close()
}
