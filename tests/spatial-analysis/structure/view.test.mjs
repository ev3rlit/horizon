import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
const root = 'docs/features/spatial-analysis/evidence-structure/'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let loaded = 0
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  await page.goto(pathToFileURL(root + 'comparison.html').href)
  for (const width of [1290, 390]) {
    await page.setViewportSize({ width, height: 945 })
    for (let i = 0; i < 6; i++) {
      await page.locator('#materials button').nth(i).click()
      const link = await page.locator('#download').evaluate((n) => n.href)
      const path = fileURLToPath(link)
      assert.match(path, /evidence-structure\/ir\/s0[1-6]\.json$/)
      const doc = JSON.parse(readFileSync(path))
      assert.deepEqual(doc.bundle.graph.source.bindings, [])
      const id = (await page.locator('#id').innerText()).split('·').at(-1).trim()
      const record = JSON.parse(readFileSync(root + 'summary.json')).summary.find((x) => x.id === id)
      assert.ok(path.endsWith('/' + record.run + '.json'))
      const details = page.locator('details')
      await details.locator('summary').click()
      for (const id of ['alternative', 'falsifier', 'reason', 'prediction']) {
        const text = await page.locator('#' + id).innerText()
        assert.ok(text.length > 6 && !text.includes('undefined'))
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await details.locator('summary').click()
      for (let j = 0; j < 4; j++) {
        await page.locator('#light button').nth(j).click()
        const sizes = await page.locator('article img').evaluateAll((images) =>
          Promise.all(
            images.map(async (img) => {
              await img.decode()
              return [
                img.naturalWidth,
                img.naturalHeight,
                img.src.startsWith('data:image/png'),
                img.alt.length > 0,
              ]
            }),
          ),
        )
        assert.deepEqual(
          sizes,
          Array.from({ length: 4 }, () => [128, 128, true, true]),
        )
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        assert.equal(await page.locator('[aria-pressed=true]').count(), 2)
        loaded += sizes.length
        if ((i < 2 && j === 0) || (i === 0 && j === 3 && width > 400))
          await page.screenshot({
            path: 'artifacts/spatial-structure/' + id + '-' + j + '-' + width + '.png',
            fullPage: true,
          })
      }
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      browser: browser.version(),
      widths: [1290, 390],
      materials: 6,
      lights: 4,
      panels: 4,
      loaded,
      errors,
    }),
  )
} finally {
  await browser.close()
}
