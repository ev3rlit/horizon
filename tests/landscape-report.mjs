import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const folder = resolve(process.env.OUT ?? 'artifacts/landscape')
const result = JSON.parse(await readFile(resolve(folder, 'results.json')))
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 960 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  await page.route(/^https?:/, (route) => {
    errors.push(route.request().url())
    return route.abort()
  })
  await page.goto(pathToFileURL(resolve(folder, 'compare.ko.html')).href)
  assert.deepEqual(errors, [])
  const el = (id) => page.locator('#' + id)
  const count = await el('view').locator('option').count()
  assert.equal(count, 8)
  const keys = new Set()
  for (let i = 0; i < count; i++) {
    const poses = await page.evaluate(async () => {
      const images = [...document.images]
      await Promise.all(images.map((img) => img.decode()))
      const digest = async (img) => {
        const bytes = Uint8Array.from(atob(img.src.split(',')[1]), (x) => x.charCodeAt(0))
        const sha = await crypto.subtle.digest('SHA-256', bytes)
        return [...new Uint8Array(sha)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
      }
      return Promise.all(images.map(digest))
    })
    const [id, v] = Object.entries(result.worlds).find(([, w]) =>
      Object.values(w.pixels).some((p) => p.sha256 === poses[0]),
    )
    const [k, shot] = Object.entries(v.pixels).find(([, p]) => p.sha256 === poses[0])
    assert.equal(poses[1], shot.controlSha256)
    keys.add(id + '/' + k)
    assert.ok((await el('pace').innerText()).includes(v.playback.fps.toFixed(2)))
    assert.ok((await el('mist').innerText()).includes(v.queue.release.interval.p95.toFixed(2)))
    if (i === 0 || i === 4)
      await page.screenshot({ path: resolve(folder, id + '-report.png'), fullPage: true })
    await el('next').click()
  }
  assert.equal(keys.size, count)
  assert.equal(await el('view').inputValue(), '0')
  for (const [button, value] of [
    ['left', 100],
    ['right', 0],
    ['both', 50],
  ]) {
    await el(button).click()
    assert.equal(await el('split').inputValue(), String(value))
  }
  await el('split').press('ArrowRight')
  assert.ok(Number(await el('split').inputValue()) > 50)
  await el('prev').click()
  assert.equal(await el('view').inputValue(), '7')
  await el('view').selectOption('1')
  await page.setViewportSize({ width: 375, height: 810 })
  const b = await el('pair').boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.26, b.y + b.height / 2)
  await page.mouse.up()
  assert.ok(Math.abs(Number(await el('split').inputValue()) - 26) < 1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: resolve(folder, 'compact-report.png'), fullPage: true })
  assert.deepEqual(errors, [])
  console.log('PASS offline PNG pairs, trace summaries, keyboard, drag and mobile layout', keys.size)
} finally {
  await browser.close()
}
