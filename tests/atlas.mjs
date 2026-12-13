import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const html = await readFile('artifacts/astra-terrain-atlas.ko.html', 'utf8')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 900 } })
  const errors = []
  const requests = []
  page.on('request', (req) => requests.push(req.url().slice(0, 80)))
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 360))
  })
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 60000 })
  assert.deepEqual(errors, [])
  assert.equal(await page.locator('nav [data-key]').count(), 17)
  const group = (key) => page.locator('nav [data-key="' + key + '"]').click()
  const current = page.locator('#grid figure')
  assert.equal(await current.count(), 12)
  const first = page.locator('button.pick').first()
  await first.click()
  await group('river')
  await first.click()
  await page.click('#compare')
  await page.locator('#view.dual img').first().waitFor()
  assert.equal(await page.locator('#view img').count(), 2)
  await page.evaluate(() =>
    Promise.all([...document.querySelectorAll('#view img')].map((img) => img.decode())),
  )
  await page.screenshot({ path: 'artifacts/atlas-compare.png' })
  await page.keyboard.press('Escape')
  await page.click('#clear')
  for (const name of await page
    .locator('nav button')
    .evaluateAll((buttons) => buttons.map((b) => b.dataset.key))) {
    await group(name)
    assert.equal(await current.count(), 12)
    const good = await page.evaluate(async () => {
      const list = [...document.querySelectorAll('#grid img')]
      for (const img of list) img.loading = 'eager'
      await Promise.all(list.map((img) => img.decode()))
      return list.every((img) => img.naturalWidth >= 950 && img.naturalHeight > 230)
    })
    assert.ok(good, name)
    assert.equal(await page.locator('#grid a[href^="https://creativecommons.org/"]').count(), 12)
    if (name === 'lava') await page.screenshot({ path: 'artifacts/atlas-desktop.png' })
    await current.last().locator('.open').click()
    await page.keyboard.press('ArrowRight')
    assert.match(await page.locator('#caption').innerText(), /1 \/ 12/)
    await page.keyboard.press('ArrowLeft')
    assert.match(await page.locator('#caption').innerText(), /12 \/ 12/)
    await page.click('#close')
  }
  await page.fill('#search', 'ridge-08')
  assert.equal(await current.count(), 1)
  await page.fill('#search', 'no-such-file-0')
  assert.equal(await current.count(), 0)
  await group('ridge')
  await page.evaluate(() => {
    location.hash = 'shore-07'
  })
  await page.locator('#lightbox[open]').waitFor()
  assert.match(await page.locator('#view b').innerText(), /^SHORE-07/)
  assert.equal(await page.locator('#view a[download]').getAttribute('download'), 'shore-07.jpg')
  await page.keyboard.press('Escape')
  await group('ridge')
  for (const width of [1140, 1024, 831, 720, 414, 375, 320]) {
    await page.setViewportSize({ width, height: 800 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  console.log('PASS offline atlas · 204 JPEGs · 17 groups · compare, navigation, search and credits')
} finally {
  await browser.close()
}
