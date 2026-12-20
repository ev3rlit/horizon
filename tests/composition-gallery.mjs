import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const dir = process.env.OUT ?? 'artifacts/composition'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
try {
  const page = await browser.newPage({ viewport: { width: 1512, height: 982 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (request) => {
    if (!request.url().startsWith('file:')) errors.push(request.url())
  })
  await page.goto(pathToFileURL(join(dir, 'index.html')).href)
  const works = page.locator('nav button')
  assert.equal(await works.count(), 11)
  const loaded = async () =>
    page.locator('#viewer img').evaluateAll((images) => Promise.all(images.map((img) => img.decode())))
  const noOverflow = async () =>
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await loaded()
  await noOverflow()
  await page.screenshot({ path: join(dir, 'gallery.png'), fullPage: true })
  for (let i = 0; i < (await works.count()); i++) {
    await works.nth(i).click()
    await loaded()
    assert.equal(await works.nth(i).getAttribute('aria-current'), 'true')
    assert.equal(
      await page.locator('h1').textContent(),
      await works.nth(i).locator('span').textContent(),
    )
    assert.ok((await page.locator('#values dt').count()) >= 2)
  }
  const slider = page.getByRole('slider')
  for (const [name, value] of [
    ['기본', '100'],
    ['적용', '0'],
    ['비교', '44'],
  ]) {
    await page.getByRole('button', { name, exact: true }).click()
    assert.equal(await slider.inputValue(), value)
  }
  await slider.press('ArrowRight')
  assert.equal(await slider.inputValue(), '45')
  await page.getByRole('button', { name: '다음 작품' }).click()
  assert.equal(await page.locator('h1').textContent(), 'Rime Valley')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await page.locator('h1').textContent(), 'Brimvík')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: /Boreal Reach/ }).click()
  await loaded()
  await noOverflow()
  await page.screenshot({ path: join(dir, 'gallery-mobile.png'), fullPage: true })
  assert.deepEqual(errors, [])
  console.log('PASS offline gallery · all images, comparison controls, keyboard, mobile viewport')
} finally {
  await browser.close()
}
