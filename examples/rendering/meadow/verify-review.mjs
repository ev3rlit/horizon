// This is a local, no-server review of captured frames. Opening the game
// would compete with timing runs, so check the launch URL without navigating.
import { strict as assert } from 'node:assert'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { startBrowser, output } from './test-browser.mjs'

const browser = await startBrowser()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1120 } })
  const faults = []
  page.on('pageerror', (e) => faults.push(e.message))
  page.on('requestfailed', (r) => faults.push(r.url()))
  await page.goto(pathToFileURL(join(output, 'review.html')).href)
  const waitForPhotos = () =>
    page.evaluate(async () => {
      await Promise.all(Array.from(document.images).map((im) => im.decode()))
      return [...document.images].every((im) => im.complete && im.naturalWidth > 0)
    })
  assert.ok(await waitForPhotos())
  await page.screenshot({ path: join(output, 'report-desktop.png'), fullPage: true })
  for (const api of ['webgpu', 'webgl2'])
    for (const h of ['1080', '2160']) {
      // Each selection swaps the full thumbnail strip. Let this load finish
      // so the next selection cannot cancel an in-flight local file read.
      await page.selectOption('#api', api)
      assert.ok(await waitForPhotos())
      await page.selectOption('#height', h)
      assert.ok(await waitForPhotos())
      for (let k = 0; k < 8; k++) {
        await page.locator('#views button').nth(k).click()
        assert.ok(await waitForPhotos())
        assert.equal(await page.locator('#photo').evaluate((img) => img.naturalHeight), +h)
        assert.equal(await page.locator('#map').evaluate((img) => img.naturalHeight), +h)
        assert.equal(await page.locator('#legend i').count(), 14)
        const url = new URL(await page.locator('#launch').getAttribute('href'))
        assert.equal(url.searchParams.get('h'), h)
        assert.equal(url.searchParams.get('api'), api)
        assert.equal(url.searchParams.get('view'), String(k + 1))
      }
    }
  await page.selectOption('#region', 'pixels')
  assert.match(await page.locator('#cover').innerText(), /8,294,400/)
  await page.locator('#chart').press('End')
  assert.match(await page.locator('#point').innerText(), /74–75/)
  await page.locator('[data-pos="50"]').click()
  assert.equal(await page.locator('#split').inputValue(), '50')
  for (const width of [1200, 990, 800, 430, 360]) {
    await page.setViewportSize({ width, height: 860 })
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth), 'overflow ' + width)
  }
  await page.screenshot({ path: join(output, 'report-mobile.png'), fullPage: true })
  assert.deepEqual(faults, [])
  console.log('Checked 32 image pairs, launch URLs, surface categories, graph and narrow layouts.')
} finally {
  await browser.close()
}
