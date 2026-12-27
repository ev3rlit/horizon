import { build } from 'esbuild'
import { mkdir, copyFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const output = resolve('artifacts/semantic-spatial-interface/v3/studio')
await mkdir(output, { recursive: true })
const entry = 'examples/interface-v3/'
await build({
  entryPoints: [entry + 'studio.ts'],
  bundle: true,
  outfile: output + '/studio.js',
  platform: 'browser',
  format: 'iife',
  minify: true,
})
for (const file of ['index.html', 'studio.css', 'badge.svg'])
  await copyFile(entry + file, output + '/' + file)
const url = pathToFileURL(output + '/index.html').href
console.log(url)
if (process.argv.includes('--test')) {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1320, height: 860 } })
    const errors = []
    page.on('pageerror', (e) => {
      console.error(e)
      errors.push(e.message)
    })
    page.setDefaultTimeout(3500)
    await page.goto(url)
    await page.locator('#hud button').waitFor()
    const values = () => page.locator('meter').evaluateAll((nodes) => nodes.map((n) => n.value / n.max))
    assert.deepEqual(await values(), [0.75, 0.5, 0.75, 0.75])
    await page.click('#damage')
    assert.deepEqual(await values(), [0.4, 0.5, 0.4, 0.4])
    await page.selectOption('#display', 'ticks')
    assert.equal(await page.locator('[data-key$="/mark"]').count(), 40)
    await page.selectOption('#width', '96')
    const width = () => page.locator('#world button').evaluate((n) => n.getBoundingClientRect().width)
    assert.equal(await width(), 96)
    await page.click('#undo')
    assert.equal(await width(), 120)
    await page.click('#redo')
    assert.equal(await width(), 96)
    await page.click('#right button')
    assert.equal(await page.textContent('#selection'), '차량 B')
    await page.click('#world button')
    assert.equal(await page.textContent('#selection'), '차량 A')
    await page.check('#pin')
    await page.click('#right button')
    assert.equal(await page.textContent('#selection'), '차량 A')
    await page.click('#save')
    assert.match(await page.textContent('#notice'), /저장/)
    await page.screenshot({ path: output + '/studio.png', fullPage: true })
    const downloaded = page.waitForEvent('download')
    await page.click('#export')
    const file = await downloaded
    await file.saveAs(output + '/fleet.ui.bundle.json')
    await page.reload()
    await page.click('#restore')
    assert.equal(await width(), 96)
    assert.equal(await page.locator('[data-key$="/mark"]').count(), 40)
    await page.selectOption('#width', '120')
    await page.setInputFiles('#import', output + '/fleet.ui.bundle.json')
    await page.waitForFunction(() => document.querySelector('#width').value === '96')
    assert.equal(await width(), 96)
    await page.click('main summary')
    const raw = JSON.parse(await page.inputValue('#source'))
    raw.placements[3].overrides.width = 120
    await page.fill('#source', JSON.stringify(raw))
    await page.click('#apply')
    assert.equal(await width(), 96)
    assert.match(await page.textContent('#difference'), /world/)
    await page.click('#approve')
    assert.equal(await width(), 120)
    raw.placements[3].overrides.width = -1
    await page.fill('#source', JSON.stringify(raw))
    await page.click('#apply')
    assert.equal(await page.isVisible('#approve'), false)
    assert.match(await page.textContent('#notice'), /80~640/)
    await page.click('#restore')
    assert.equal(await width(), 96)
    await page.click('main summary')
    const slider = page.locator('#interval input[type=range]').nth(1)
    await slider.press('ArrowRight')
    await page.getByText('구간 적용', { exact: true }).click()
    assert.doesNotMatch(await page.textContent('#delta'), /-35/)
    await page.click('#browse')
    const examples = await page
      .locator('#example option')
      .evaluateAll((nodes) => nodes.map((n) => n.value))
    assert.ok(examples.length >= 17)
    for (const value of examples) {
      await page.selectOption('#example', value)
      assert.ok(await page.locator('#demo [data-key]').count(), value)
    }
    await page.selectOption('#example', 'everlight/button')
    await page.locator('#demo button').press('Enter')
    assert.match(await page.textContent('#event'), /activate/)
    await page.selectOption('#example', 'relay/indicator')
    await page.selectOption('#palette', 'relay')
    assert.equal(await page.locator('#demo [data-key$="/mark"]').count(), 10)
    await page.screenshot({ path: output + '/catalogue.png' })
    await page.click('#closeLibrary')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.selectOption('#theme', 'night')
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true)
    await page.screenshot({ path: output + '/mobile.png', fullPage: true })
    assert.deepEqual(errors, [])
    console.log(browser.version(), 'studio interaction and restoration passed')
  } finally {
    await browser.close()
  }
}
