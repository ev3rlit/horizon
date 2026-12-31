// Test the local comparison controls. This is not an audience session or GPU benchmark.
import { chromium } from 'playwright'
import { withGpuLock, within } from '../../../../../../packages/rendering/tools/gpu-guard.ts'
import { pathToFileURL } from 'node:url'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { names, shots } from './evaluate.mjs'
const [root] = process.argv.slice(2)
const pageUrl = pathToFileURL(join(root, 'samples.html')).href
const source = readFileSync(join(root, 'samples.html'))
const plates = JSON.parse(readFileSync(join(root, 'plates.json')))
const dir = join(root, 'viewer')
mkdirSync(dir, { recursive: true })
await withGpuLock(async () => {
  let browser
  try {
    await within('offline.04.viewer', 90000, async () => {
      browser = await chromium.launch({
        channel: 'chrome',
        chromiumSandbox: true,
        ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
        timeout: 15000,
      })
      const page = await browser.newPage()
      const report = {
        browser: browser.version(),
        html: createHash('sha256').update(source).digest('hex'),
        layouts: [],
        requests: [],
        errors: [],
      }
      page.setDefaultTimeout(5000)
      page.on('pageerror', (e) => report.errors.push(e.message))
      page.on('request', (request) => {
        if (/^https?:/.test(request.url())) report.requests.push(request.url())
      })
      await page.goto(pageUrl)
      const button = (id, n) => page.locator('#' + id + ' button').nth(n)
      const layout = async () => {
        const bounds = await page.evaluate(async () => {
          await Promise.all([...document.images].map((img) => img.decode()))
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
          const rect = (id) => document.querySelector(id).getBoundingClientRect()
          const target = rect('#target'),
            frame = rect('#stage')
          return {
            overflow: document.documentElement.scrollWidth > innerWidth,
            fits:
              target.left >= frame.left - 1 &&
              target.right <= frame.right + 1 &&
              target.top >= frame.top - 1 &&
              target.bottom <= frame.bottom + 1,
            dimensions: [...document.images].map((i) => [i.naturalWidth, i.naturalHeight]),
            title: document.querySelector('h1').textContent,
            cells: document.querySelectorAll('tbody tr td').length,
            controls: rect('#zoom').width,
          }
        })
        assert(!bounds.overflow && bounds.fits && bounds.controls > 50, JSON.stringify(bounds))
        assert.equal(bounds.cells, 12)
        return bounds
      }
      for (const [width, height] of [
        [1440, 920],
        [390, 844],
        [320, 640],
      ]) {
        await page.setViewportSize({ width, height })
        const row = { width, height, shots: [], pairs: 0, zoomed: 0 }
        for (const [i, name] of names.entries()) {
          await button('shots', i).click()
          await button('levels', 0).click()
          const state = await layout()
          assert.deepEqual(state.dimensions, [shots.views[i].size, shots.views[i].size])
          row.shots.push(state.title)
          await page.evaluate(() => window.scrollTo(0, 0))
          if (width > 320)
            await page.screenshot({ path: join(dir, name + '-' + width + '.png'), fullPage: true })
          await page.locator('#split').press('ArrowRight')
          assert.equal(await page.locator('#split').inputValue(), '51')
          for (const [id, v] of [
            ['less', '100'],
            ['more', '0'],
            ['middle', '50'],
          ]) {
            await page.locator('#' + id).click()
            assert.equal(await page.locator('#split').inputValue(), v)
          }
          await page.locator('#zoom').click()
          for (const j of [0, 1, 2]) {
            await button('zones', j).click()
            await layout()
            assert.equal(await button('zones', j).getAttribute('aria-pressed'), 'true')
            row.zoomed++
          }
          if (width === 1440 && i === 0)
            await page.screenshot({ path: join(dir, 'bridge.png'), fullPage: true })
          await page.locator('#zoom').click()
          for (const [j, n] of [256, 256, 64].entries()) {
            await button('levels', j).click()
            await layout()
            assert.equal(
              await page.locator('#download').getAttribute('download'),
              name + '-' + n + '.png',
            )
            row.pairs++
          }
          if (width === 1440) {
            const action = page.waitForEvent('download')
            await page.locator('#download').click()
            const download = await action
            const bytes = readFileSync(await download.path())
            assert.equal(createHash('sha256').update(bytes).digest('hex'), plates[name][64].png)
          }
        }
        report.layouts.push(row)
      }
      assert.deepEqual(report.requests, [])
      assert.deepEqual(report.errors, [])
      console.log(JSON.stringify(report, null, 2))
    })
  } finally {
    await browser?.close()
  }
})
