// The review file must travel without a server, linked media or a GPU.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { sha } from '../scripts/sequence/store.mjs'

const folder = 'artifacts/sand-review'
const file = resolve('artifacts/astra-sand-review.ko.html')
await mkdir(folder, { recursive: true })
const stills = JSON.parse(await readFile('artifacts/sand-webgpu/results.json', 'utf8'))
const shot = JSON.parse(await readFile('artifacts/sand-reel/review.json', 'utf8'))
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    offline: true,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 250))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  await page.goto(pathToFileURL(file).href)
  const capture = async (name) => page.screenshot({ path: join(folder, name + '.png'), fullPage: true })
  const check = async () => {
    const scene = await page.evaluate(async () => {
      const images = Array.from(document.images)
      await Promise.all(images.map((i) => i.decode()))
      return {
        images: images.map((i) => [i.naturalWidth, i.naturalHeight]),
        selected: document.querySelectorAll('[aria-pressed=true]').length,
        stats: document.querySelectorAll('dd').length,
        overflow: document.documentElement.scrollWidth - innerWidth,
      }
    })
    assert.equal(scene.images.length, 8)
    assert.ok(scene.images.every(([x, y]) => x === stills.width && y === stills.height))
    assert.deepEqual([scene.selected, scene.stats, scene.overflow], [1, 3, 0])
    assert.deepEqual(errors, [])
  }
  await check()
  await capture('ridge')
  const buttons = page.locator('#views button')
  const expected = [
    ['before', 'after'],
    ['before', 'after'],
    ['overview', 'bed'],
    ['after', 'wind'],
    ['no-ripples', 'after'],
    ['no-saltation', 'gust'],
  ]
  for (const [i, pair] of expected.entries()) {
    await buttons.nth(i).click()
    await check()
    const row = stills.worlds[i === 1 || i === 2 ? 1 : 0]
    const urls = await page.evaluate(() =>
      ['#left', '#right'].map((q) => document.querySelector(q).src.split(',')[1]),
    )
    assert.deepEqual(
      urls.map((v) => sha(Buffer.from(v, 'base64'))),
      pair.map((key) => row.captures[key]),
    )
    const bar = page.locator('#wipe')
    await bar.press('ArrowRight')
    assert.equal(await bar.inputValue(), '43')
    for (const [name, value] of [
      ['onlyLeft', 100],
      ['onlyRight', 0],
      ['split', 50],
    ]) {
      await page.locator('#' + name).click()
      assert.equal(await bar.inputValue(), String(value))
    }
    if (i === 2) {
      assert.equal(await page.locator('#legend .key').count(), 3)
      await capture('bed')
    }
    const box = await bar.boundingBox()
    await page.mouse.click(box.x + box.width * 0.23, box.y + box.height / 2)
    assert.ok(Math.abs(+(await bar.inputValue()) - 23) < 2)
  }
  await page.click('#next')
  assert.equal(await buttons.first().getAttribute('aria-pressed'), 'true')
  await page.click('#prev')
  assert.equal(await buttons.last().getAttribute('aria-pressed'), 'true')
  await page.click('#play')
  await page.waitForFunction(() => document.querySelector('video').currentTime > 0.1)
  const movie = await page.locator('video').evaluate(async (v) => {
    v.pause()
    v.currentTime = 13
    await new Promise((ok) => v.addEventListener('seeked', ok, { once: true }))
    const raw = Uint8Array.from(atob(v.src.split(',')[1]), (c) => c.charCodeAt(0))
    const hash = await crypto.subtle.digest('SHA-256', raw)
    return [
      v.videoWidth,
      v.videoHeight,
      v.duration,
      v.currentTime,
      Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join(''),
    ]
  })
  assert.deepEqual(movie, [1920, 800, 16, 13, shot.mp4.sha256])
  await capture('video')
  await page.keyboard.press('Escape')
  assert.ok(await page.locator('dialog').isHidden())
  for (const [width, height] of [
    [1280, 720],
    [768, 1024],
    [390, 844],
    [340, 740],
  ]) {
    await page.setViewportSize({ width, height })
    for (const index of [0, 1, 2, 3, 4, 5]) {
      await buttons.nth(index).click()
      await check()
      if (index === 2) await capture('bed-' + width)
    }
    await page.locator('summary').click()
    await check()
    assert.ok((await page.locator('#credits').textContent()).includes('sand_03'))
    await page.locator('summary').click()
  }
  assert.deepEqual(errors, [])
  console.log('PASS offline · 6 pairs · PNG and H.264 hashes · keyboard and pointer · 5 layouts')
} finally {
  await browser.close()
}
