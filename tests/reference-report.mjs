import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'

const root = process.argv[2] ?? 'artifacts/reference/validation'
const html = await readFile(join(root, 'index.html'), 'utf8')
const browser = await chromium.launch({
  chromiumSandbox: true,
  executablePath: process.env.CHROMIUM_PATH,
})
try {
  const page = await browser.newPage({ offline: true })
  const issues = []
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('request', (r) => issues.push(r.url()))
  await page.setContent(html)
  const canvas = page.locator('canvas')
  const sample = page.locator('#sample')
  const initial = await sample.textContent()
  const current = () => canvas.evaluate((c) => c.toDataURL())
  assert.equal(await page.locator('#patches tr').count(), 3)
  assert.equal(await page.locator('#errors tr').count(), 4)
  assert.match(initial, /Everlight 0\./)
  const views = new Set()
  for (const id of ['direct', 'indirect', 'difference', 'cycles', 'path']) {
    const button = page.locator('[data-id=' + id + ']')
    await button.click()
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
    views.add(await current())
  }
  assert.equal(views.size, 5)
  const base = await current()
  await page.locator('#ev').fill('2')
  assert.notEqual(await current(), base)
  assert.equal(await sample.textContent(), initial)
  await page.locator('#ev').fill('0')
  await page.locator('#boxes').uncheck()
  assert.notEqual(await current(), base)
  await page.locator('#boxes').check()
  assert.equal(await current(), base)
  await canvas.press('ArrowLeft')
  assert.equal(await page.locator('#pos').textContent(), '(53, 133)')
  const box = await canvas.boundingBox()
  await canvas.click({ position: { x: (box.width * 90.5) / 320, y: (box.height * 30.5) / 180 } })
  assert.equal(await page.locator('#pos').textContent(), '(90, 30)')
  assert.equal(
    (await sample.textContent()).split(' ')[1],
    (await page.locator('#target').textContent()).split(' ')[1],
  )
  await canvas.click({ position: { x: (box.width * 54.5) / 320, y: (box.height * 133.5) / 180 } })
  for (const width of [1440, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    assert.doesNotMatch(await page.locator('main').innerText(), /NaN|undefined|Infinity/)
    await page.screenshot({ path: join(root, 'viewer-' + width + '.png'), fullPage: true })
  }
  assert.deepEqual(issues, [])
  console.log('Offline comparison, exposure, region overlays, linear probe and four viewports passed.')
} finally {
  await browser.close()
}
