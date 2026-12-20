import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { toSRGB } from '../scripts/reference/polar/colour.ts'
import { checkGeometry } from './reference-polar-geometry.mjs'

const root = process.argv[2] ?? 'artifacts/reference/polar-relay'
const read = (name) => readFile(join(root, name))
const report = JSON.parse(await read('report.json'))
assert.equal(report.pass, true)
const overlay = await read('overlay.png')
assert.equal(createHash('sha256').update(overlay).digest('hex'), report.overlay)
const blended = PNG.sync.read(overlay),
  source = toSRGB(PNG.sync.read(await readFile('docs/references/polar-relay.png'))),
  study = PNG.sync.read(await read('study.png'))
for (let i = 0; i < blended.data.length; i++) {
  assert.equal(blended.data[i], Math.round((source.data[i] + study.data[i]) / 2))
}
const browser = await chromium.launch({
  chromiumSandbox: true,
  executablePath: process.env.CHROMIUM_PATH,
})
try {
  const page = await browser.newPage({ offline: true })
  const issues = []
  page.on('request', (request) => issues.push(request.url()))
  page.on('pageerror', (error) => issues.push(error.message))
  await page.setContent((await read('index.html')).toString())
  const byId = (id) => page.locator('#' + id)
  const click = (mode) => page.locator('[data-mode=' + mode + ']').click()
  const checkImage = async () => {
    await byId('top').evaluate((img) => img.decode())
    assert.deepEqual(
      await byId('top').evaluate((img) => [img.naturalWidth, img.naturalHeight]),
      [1620, 929],
    )
  }
  const views = Object.keys(report.plates)
  await checkImage()
  const selected = ['winter', 'winterPath', 'developed', 'study'].find((id) => views.includes(id))
  assert.equal(await byId('candidate').inputValue(), selected)
  assert.equal(await page.locator('#rows tr').count(), 54)
  assert.equal(await page.locator('#points circle').count(), 54)
  assert.equal(await byId('points').isVisible(), false)
  for (const width of [1440, 768, 375, 320]) {
    await page.setViewportSize({ width, height: width > 768 ? 1020 : 840 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const rect = await byId('stage').boundingBox()
    assert.ok(Math.abs(rect.width / rect.height - 1620 / 929) < 0.001)
    await page.screenshot({ path: join(root, 'viewer-' + width + '.png'), fullPage: true })
    await byId('stage').click({ position: { x: rect.width * 0.25, y: rect.height * 0.33 } })
    assert.ok(Math.abs(Number(await byId('balance').inputValue()) - 75) <= 1)
    await byId('reset').click()
    await byId('balance').press('ArrowRight')
    assert.equal(await byId('amount').textContent(), '51%')
    await byId('reset').click()
    await page.locator('summary').click()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.locator('summary').click()
  }
  await byId('marks').check()
  assert.ok(await byId('points').isVisible())
  assert.ok(await byId('legend').isVisible())
  await click('mix')
  assert.equal(await byId('top').evaluate((img) => img.style.opacity), '0.5')
  await byId('onlyBase').click()
  assert.equal(await byId('top').evaluate((img) => img.style.opacity), '0')
  await byId('onlyRender').click()
  assert.equal(await byId('top').evaluate((img) => img.style.opacity), '1')
  await click('diff')
  assert.equal(await byId('slider').isVisible(), false)
  assert.equal(await byId('top').evaluate((img) => getComputedStyle(img).mixBlendMode), 'difference')
  assert.equal(await byId('pair').evaluate((el) => getComputedStyle(el).filter), 'brightness(3)')
  await checkImage()
  for (const name of views) {
    await byId('candidate').selectOption(name)
    await checkImage()
    assert.equal(await byId('top').getAttribute('data-id'), name)
    assert.equal(await byId('slider').isVisible(), false)
    const src = await byId('top').getAttribute('src')
    assert.equal(
      createHash('sha256')
        .update(Buffer.from(src.split(',')[1], 'base64'))
        .digest('hex'),
      report.plates[name],
    )
  }
  await byId('marks').uncheck()
  await byId('candidate').selectOption('study')
  await checkImage()
  // At native resolution, check the actual composited browser output
  // against the independently generated 8-bit difference map. Snap the
  // stage to a pixel boundary so a fractional document offset adds no row.
  await page.setViewportSize({ width: 1800, height: 1200 })
  const native = await page.addStyleTag({
    content:
      '#stage {position:fixed;inset:0 auto auto 0;width:1620px;z-index:2} .caption {display:none}',
  })
  const displayed = PNG.sync.read(
    await byId('stage').screenshot({ path: join(root, 'viewer-difference.png') }),
  )
  const diff = PNG.sync.read(await read('difference-x3.png'))
  assert.equal(displayed.width, diff.width)
  assert.equal(displayed.height, diff.height)
  let delta = 0
  for (let i = 0; i < diff.data.length; i++) {
    const actual = Math.min(255, 3 * Math.abs(source.data[i] - study.data[i]))
    if (i % 4 !== 3) assert.equal(diff.data[i], actual)
    delta = Math.max(delta, Math.abs(diff.data[i] - displayed.data[i]))
  }
  console.log('Native-resolution difference, peak code error', delta)
  assert.ok(delta <= 3)
  await native.evaluate((style) => style.remove())
  await click('wipe')
  assert.equal(await byId('slider').isVisible(), true)
  assert.equal(await byId('top').evaluate((img) => getComputedStyle(img).mixBlendMode), 'normal')
  if (views.includes('winterPath')) {
    assert.ok(report.winter.light.peak < 2e-7)
    await page.setViewportSize({ width: 1440, height: 1024 })
    await byId('compare').click()
    await byId('areas').waitFor({ state: 'visible' })
    await checkImage()
    for (const [id, name] of [
      ['base', 'without'],
      ['top', 'winterPath'],
    ]) {
      const src = await byId(id).getAttribute('src')
      assert.equal(
        createHash('sha256')
          .update(Buffer.from(src.split(',')[1], 'base64'))
          .digest('hex'),
        report.plates[name],
      )
    }
    const buttons = byId('areas').getByRole('button')
    assert.equal(await buttons.count(), 4)
    const crops = byId('inspection').locator('.crop')
    assert.equal(await crops.count(), 3)
    for (let i = 3; i >= 0; i--) {
      await buttons.nth(i).click()
      assert.equal(await byId('highlight').isVisible(), true)
      const region = await byId('highlight').boundingBox(),
        divider = await byId('line').boundingBox()
      assert.ok(Math.abs(region.x + region.width / 2 - divider.x) < 10)
      const key = ['facade', 'stairBase', 'litSnow', 'snow'][i]
      for (const [index, name] of ['without', 'winterPath', 'indirect'].entries()) {
        const crop = crops.nth(index)
        const img = crop.locator('img')
        await img.evaluate((el) => el.decode())
        if (i === 3) {
          const src = await img.getAttribute('src')
          assert.equal(
            createHash('sha256')
              .update(Buffer.from(src.split(',')[1], 'base64'))
              .digest('hex'),
            report.plates[name],
          )
        }
        const box = await crop.boundingBox()
        const image = await img.boundingBox()
        const target = await crop.locator('span').boundingBox()
        assert.ok(target.x > box.x && target.x + target.width < box.x + box.width)
        assert.ok(target.y > box.y && target.y + target.height < box.y + box.height)
        const x = ((target.x - image.x) * 1620) / image.width
        const y = ((target.y - image.y) * 929) / image.height
        const rect = [
          x,
          y,
          x + (target.width * 1620) / image.width,
          y + (target.height * 929) / image.height,
        ]
        assert.deepEqual(rect.map(Math.round), report.winter.light.regions[key].rect)
      }
    }
    await page.screenshot({ path: join(root, 'viewer-light.png'), fullPage: true })
    await byId('onlyBase').click()
    assert.equal(await byId('balance').inputValue(), '0')
    await byId('onlyRender').click()
    assert.equal(await byId('balance').inputValue(), '100')
    await page.setViewportSize({ width: 320, height: 750 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await buttons.first().click()
    assert.equal(await byId('inspection').isVisible(), false)
    await buttons.last().click()
    await byId('compare').click()
    await byId('candidate').waitFor({ state: 'visible' })
    assert.equal(await byId('highlight').isVisible(), false)
    assert.equal(await byId('inspection').isVisible(), false)
  }
  assert.deepEqual(issues, [])
  assert.equal(
    await page.getByRole('link', { name: '3D 구조 검수 열기 →' }).getAttribute('href'),
    'geometry.html',
  )
  await checkGeometry(browser, root)
  console.log('Offline comparison passed at 320, 375, 768 and 1440 px', views)
} finally {
  await browser.close()
}
