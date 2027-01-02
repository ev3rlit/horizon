// Runs against the local artifact only. A fresh, disposable browser context owns the test votes.
import { chromium } from 'playwright'
import { withGpuLock } from '../../packages/rendering/tools/gpu-guard.ts'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2], 'blind')
const { conditions } = JSON.parse(readFileSync(resolve(root, '../private/frozen.json')))
const labels = ['ref', ...'ABCDEFG'.slice(0, conditions.length)]
const last = labels.at(-1)
const desktop = process.argv.includes('--desktop')
async function check() {
  const browser = await chromium.launch({
    chromiumSandbox: true,
    channel: 'chrome',
    headless: !desktop,
    args: ['--disable-gpu', '--disable-accelerated-2d-canvas', '--disable-webgpu'],
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
      acceptDownloads: true,
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route(/^https?:/, (r) => {
      errors.push('Network request from a local ballot')
      return r.abort()
    })
    await page.goto(pathToFileURL(join(root, 'index.html')).href)
    async function loaded(n) {
      await page.waitForFunction(
        (n) =>
          document.querySelectorAll('canvas').length === n &&
          [...document.querySelectorAll('canvas')].every(
            (c) => c.getContext('2d').getImageData(10, 10, 1, 1).data[3] === 255,
          ),
        n,
        { timeout: 10000 },
      )
    }
    await loaded(labels.length)
    assert.deepEqual(await page.locator('canvas').evaluateAll((a) => a.map((c) => c.dataset.id)), labels)
    await page.screenshot({ path: join(root, 'contact.png'), fullPage: true })
    const click = (s) => page.locator(s).click()
    await click('canvas[data-id=B]')
    await loaded(2)
    await click('[data-page=detail]')
    await loaded(3)
    await page.selectOption('#pickB', last)
    await click('#swap')
    for (const type of ['directional', 'oblique', 'hdri', 'diffuse'])
      await click('[data-mode=' + type + ']')
    await click('[data-res="1024"]')
    for (const value of ['color', 'height', 'roughness', 'normal'])
      await page.selectOption('#channel', value)
    await click('#repeat')
    await click('#more')
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('canvas')).every(
        (c) => c.dataset.view === '1024-normal' && c.style.visibility === 'visible',
      ),
    )
    await click('#reset')
    await click('[data-rate=' + last + ']')
    for (const row of [0, 1, 2, 3])
      await page
        .locator('button[data-row="' + row + '"]')
        .nth(row === 3 ? 5 : row)
        .click()
    await page.locator('textarea').fill('test')
    await page.reload()
    await loaded(labels.length)
    assert.ok((await page.locator('#progress').innerText()).startsWith('1 / ' + conditions.length))
    const [download] = await Promise.all([page.waitForEvent('download'), click('#export')])
    const vote = JSON.parse(readFileSync(await download.path()))
    assert.equal(vote.answers[last].note, 'test')
    assert.deepEqual(Object.values(vote.answers[last].ratings), [1, 2, 3, null])
    assert.deepEqual(Object.keys(vote.answers), labels.slice(1))
    await page.setViewportSize({ width: 390, height: 844 })
    for (const mode of ['all', 'detail', 'duo']) {
      await click('[data-page=' + mode + ']')
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        mode + ' overflow',
      )
    }
    assert.deepEqual(errors, [])
    console.log(
      'Local blind UI: all panels, comparison, channels, lights, zoom, repeat, votes, reload, export and mobile width checked',
    )
  } finally {
    await browser.close()
  }
}
// The headed desktop check only exercises offline 2D images in a software-rendered window.
// Headless Chrome must use the engine's exclusive browser reservation.
if (desktop) await check()
else await withGpuLock(check)
