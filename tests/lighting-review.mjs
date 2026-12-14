import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { sha } from '../scripts/sequence/store.mjs'
import { root, collections, base } from '../scripts/lighting-review/plan.mjs'

const errors = []
const data = JSON.parse(await readFile(join(root, 'measurements.json'), 'utf8'))
assert.equal(data.base, base)
if (data.movie) {
  assert.equal(data.movie.frames, 648)
  assert.equal(sha(await readFile(join(root, 'film.mp4'))), data.movie.sha256)
}
assert.equal(data.records.length, collections.flatMap((g) => g.views).length)
if (data.samples)
  assert.equal(
    data.records.filter((r) => r.images.path).length,
    collections.flatMap((g) => g.trace).length,
  )
assert.ok(data.records.every((r) => r.images.before.delta.max > 10 && r.images.live.delta.max === 0))
for (const row of data.records) {
  assert.deepEqual(row.images.legacy.environment, row.images.relit.environment)
  assert.equal(row.images.legacy.exposure, row.images.relit.exposure)
  assert.equal(row.images.legacy.gap, row.images.relit.gap)
  assert.ok(row.lightDelta.mean > 0 && row.lightDelta.max > 1, row.key)
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
const folder = join(root, 'checks')
await mkdir(folder, { recursive: true })
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
      offline: true,
    })
    page.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!/^(file|data):/.test(r.url())) errors.push(r.url())
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const ready = async (key) => {
      await page.waitForFunction((key) => {
        const img = document.querySelector('#second')
        return (
          location.hash === '#' + key &&
          document.querySelector('#loading').hidden &&
          img.complete &&
          img.naturalWidth > 0
        )
      }, key)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }
    const valid = () =>
      page.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0))
    await page.goto(pathToFileURL(join(root, 'index.html')).href)
    await ready('09-scarp')
    assert.equal(await page.locator('#movie').isVisible(), !!data.movie)
    if (data.movie) assert.equal(await page.locator('#movie').getAttribute('href'), 'film.mp4')
    await page.screenshot({ path: join(folder, width + '-viewer.png'), fullPage: true })
    const area = await page.locator('#mix').boundingBox()
    await page.mouse.move(area.x + area.width * 0.385, area.y + area.height / 2)
    await page.mouse.down()
    await page.mouse.move(area.x + area.width * 0.72, area.y + area.height / 2, { steps: 8 })
    await page.mouse.up()
    const cut = Number(await page.locator('#mix').inputValue())
    assert.ok(cut > 690 && cut < 750)
    await button('B').click()
    assert.equal(await page.locator('#mix').inputValue(), '0')
    await button('비교').click()
    assert.equal(Number(await page.locator('#mix').inputValue()), cut)
    await button('두 화면 바꾸기').click()
    assert.equal(await page.locator('#right').inputValue(), 'before')
    await button('두 화면 바꾸기').click()
    if (data.samples) {
      await page.locator('#right').selectOption('path')
      await ready('09-scarp')
      assert.match(await page.locator('#second').getAttribute('src'), /scarp-path\.png$/)
      await page.locator('#left').selectOption('live')
      await ready('09-scarp')
      await page.locator('summary').click()
      assert.match(await page.locator('#facts').innerText(), /평균 RGB/)
      await page.locator('summary').click()
    }
    for (const row of data.records) {
      if (!(await button(row.shot.label).count())) await button(row.place).click()
      await button(row.shot.label).click()
      await ready(row.key)
      await page.waitForFunction(() => [...document.images].every((i) => i.complete))
      assert.ok(await valid(), row.key)
      for (const channel of ['legacy', 'relit', 'plain', 'sky', 'direct', 'side', 'bounce']) {
        await page.locator('#left').selectOption(channel)
        await ready(row.key)
        const file = await page.locator('#first').getAttribute('src')
        assert.ok(file.endsWith(row.images[channel].file))
      }
    }
    await button('다음 시점').click()
    await ready('09-scarp')
    await button('이전 시점').click()
    await ready('08-clay')
    if (width > 1000) {
      await button('전체 화면').click()
      await button('전체 화면 닫기').click()
    }
    await page.close()
    console.log(
      width + ' × ' + height,
      'offline, compare, original PNGs, ' + data.records.length + ' poses',
    )
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
