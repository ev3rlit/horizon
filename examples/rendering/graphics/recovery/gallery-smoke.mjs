// Open the saved file without a server, GPU, cookies or network access.
// This checks the inspection UI and is not a rendering performance sample.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { existsSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { exclusive } from '../guard.ts'

const file = pathToFileURL(resolve('docs/features/graphics/v1/measurements/recovery/index.html'))
await exclusive(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-gpu', '--disable-background-networking'],
  })
  try {
    const errors = []
    const page = await browser.newPage({ viewport: { width: 1350, height: 900 }, offline: true })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('requestfailed', (r) => errors.push(r.url()))
    page.on('request', (r) => {
      if (!r.url().startsWith('file:')) errors.push(r.url())
    })
    await page.goto(file.href)
    const api = page.locator('#api'),
      scene = page.locator('#scene')
    const left = page.locator('article').first()
    const image = left.locator('img')
    const ready = () =>
      page.evaluate(async () => {
        const panels = [...document.querySelectorAll('article')]
        await Promise.all(panels.map((p) => p.querySelector('img').decode()))
        return panels.every((p) => {
          const im = p.querySelector('img')
          return (
            im.naturalWidth > 0 &&
            im.src === p.querySelector('a').href &&
            p.querySelector('.detail').style.backgroundImage.includes(im.src) &&
            p.querySelector('span').textContent.includes('RGB')
          )
        })
      })
    let count = 0
    for (const [driver, n] of [
      ['webgl2', 22],
      ['webgpu', 13],
    ]) {
      await api.selectOption(driver)
      assert.equal(await scene.locator('option').count(), n)
      for (let i = 0; i < n; i++) {
        await scene.selectOption({ index: i })
        assert(await ready())
        assert((await page.locator('#note').innerText()).length > 0)
        const initial = await page.locator('#position').innerText()
        await image.press('ArrowRight')
        assert.notEqual(await page.locator('#position').innerText(), initial)
        await page.locator('#reset').click()
        assert.equal(await page.locator('#position').innerText(), initial)
        const select = left.locator('select')
        await select.selectOption({ index: 0 })
        assert(await ready())
        count++
      }
    }
    await api.selectOption('webgl2')
    for (const [width, height] of [
      [1350, 900],
      [390, 844],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height })
      assert(await ready())
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await image.click({ position: { x: 1, y: 1 } })
      assert.notEqual(await page.locator('#position').innerText(), '(665, 416)')
      await page.locator('#reset').click()
      assert.equal(await page.locator('#position').innerText(), '(665, 416)')
      if (process.env.GRAPHICS_PREVIEW)
        await page.screenshot({
          path: resolve(process.env.GRAPHICS_PREVIEW, 'gallery-' + width + '.png'),
          fullPage: true,
        })
    }
    const costFile = new URL('costs.html', file)
    await page.goto(costFile.href)
    let records = 0
    const results = JSON.parse(readFileSync(new URL('audit.json', file))).campaign.rows
    for (const width of [1350, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      for (const backend of ['webgl2', 'webgpu'])
        for (const h of ['720', '1080']) {
          await page.locator('#api').selectOption(backend)
          await page.locator('#size').selectOption(h)
          const choices = results.filter((r) => r.id.startsWith(backend + '-' + h + '-'))
          assert.equal(await page.locator('#bars button').count(), 4)
          assert.equal(
            await page.locator('#status').textContent(),
            choices.filter((r) => r.saved !== 'baseline').length + ' / 4 통과',
          )
          for (const [i, row] of choices.entries()) {
            const select = page.locator('#bars button').nth(i)
            await select.click()
            assert.equal(await select.getAttribute('aria-pressed'), 'true')
            const each = page.locator('article')
            const list = [row.baseline, ...row.tested]
            assert.equal(await each.count(), list.length)
            for (const [j, x] of list.entries()) {
              assert.equal(await each.nth(j).locator('strong').textContent(), x.gpu95.toFixed(3) + ' ms')
              assert.equal(await each.nth(j).locator('a').count(), x.orders ? 2 : 1)
            }
            for (const link of await page
              .locator('a')
              .evaluateAll((nodes) => nodes.map((n) => n.href))) {
              assert(link.startsWith('file:') && existsSync(new URL(link)), link)
            }
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
            if (process.env.GRAPHICS_PREVIEW && h === '1080' && i === 2) {
              await page.screenshot({
                path: resolve(process.env.GRAPHICS_PREVIEW, backend + '-costs-' + width + '.png'),
                fullPage: true,
              })
            }
            records++
          }
        }
    }
    assert.equal(records, 48)
    assert.deepEqual(errors, [])
    console.log(
      count,
      'comparisons,',
      records,
      'cost settings across 3 viewport widths, no remote requests',
    )
  } finally {
    await browser.close()
  }
})
