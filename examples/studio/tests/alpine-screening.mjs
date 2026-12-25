import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { hash } from '../scripts/alpine-audit.mjs'
const root = resolve(process.env.SCREEN ?? 'artifacts/Everlight-Alpine')
const out = resolve(process.env.OUT ?? 'artifacts/alpine-screen')
await mkdir(out, { recursive: true })
const manifest = (await readFile(join(root, 'SHA256SUMS'), 'utf8')).trimEnd().split('\n')
const entries = new Map()
for (const line of manifest) {
  const [sum, path] = line.split('  ')
  assert.match(path, /^[\w.\/-]+$/)
  assert.ok(resolve(root, path).startsWith(root + '/') || resolve(root, path).startsWith(root + '\\'))
  assert.ok(!entries.has(path))
  assert.equal(hash(await readFile(join(root, path))), sum, path)
  entries.set(path, sum)
}
const evidence = {
  index: entries.get('index.html'),
  hashes: entries.size,
  offline: true,
  videos: [],
  photos: [],
  layouts: [],
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  headless: true,
})
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 1010 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 180))
  })
  page.on('request', (r) => {
    if (/^https?:/i.test(r.url())) errors.push(r.url())
  })
  await page.goto(pathToFileURL(join(root, 'index.html')).href)
  const playlist = page.locator('#playlist button')
  const photos = page.locator('#frames button')
  await page
    .waitForFunction(() => document.querySelectorAll('#playlist button').length === 5, null, {
      timeout: 4500,
    })
    .catch((e) => {
      throw Error([e.message, ...errors].join(' '))
    })
  await page.evaluate(() =>
    Promise.all([...document.querySelectorAll('.thumb img')].map((im) => im.decode())),
  )
  const data = await page.evaluate(() => JSON.parse(document.querySelector('#data').textContent))
  await page.waitForFunction(() => document.querySelector('video').readyState >= 1)
  assert.equal(data.gallery.length, 12)
  assert.equal(await photos.count(), 12)
  assert.equal(await page.locator('#screen').evaluate((f) => f.paused), true)
  for (const name of await page
    .locator('a')
    .evaluateAll((a) => a.map((x) => x.getAttribute('href')).filter((x) => x && !x.startsWith('#'))))
    assert.ok(entries.has(name), name)
  for (const [width, height] of [
    [390, 844],
    [320, 690],
    [844, 390],
    [1024, 768],
    [1440, 1010],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => document.fonts.ready)
    const layout = await page.evaluate(() => {
      const rect = document.querySelector('video').getBoundingClientRect()
      return {
        scroll: document.documentElement.scrollWidth,
        width: innerWidth,
        height: innerHeight,
        video: [Math.round(rect.width), Math.round(rect.height)],
        buttons: [...document.querySelectorAll('.films button')].every(
          (t) => t.getBoundingClientRect().height > 42,
        ),
      }
    })
    assert.ok(layout.buttons && layout.scroll <= width + 1, JSON.stringify(layout))
    evidence.layouts.push(layout)
    if (width === 1440 || width === 390 || width === 1024)
      await page.screenshot({ path: join(out, 'opening-' + width + '.png') })
  }
  for (let i = 0; i < data.films.length; i++) {
    const item = data.films[i]
    if (i === 0) await page.locator('#start').click()
    else await playlist.nth(i).click()
    assert.equal(await page.locator('#start').isVisible(), false)
    assert.ok(await page.locator('#screen').evaluate((v) => v.controls))
    await page
      .waitForFunction(
        (file) => {
          const f = document.querySelector('video')
          return f.currentSrc.endsWith(file) && f.currentTime > 0.32 && !f.paused && f.readyState >= 2
        },
        item.src,
        { timeout: 9500 },
      )
      .catch((e) => {
        throw Error([e.message, ...errors].join(' '))
      })
    const detail = await page.locator('#screen').evaluate((v) => {
      v.pause()
      return {
        width: v.videoWidth,
        height: v.videoHeight,
        currentTime: v.currentTime,
        ready: v.readyState,
        error: v.error?.message ?? null,
      }
    })
    assert.deepEqual([detail.width, detail.height, detail.error], [1920, 800, null])
    assert.equal(await playlist.nth(i).getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('#original').getAttribute('href'), item.src)
    assert.equal(await page.locator('#playing').textContent(), item.label)
    assert.equal(await page.locator('#meter').isVisible(), i === 1)
    assert.equal(await page.locator('#error').isVisible(), false)
    assert.equal(await page.locator('#steps').isVisible(), i === 1)
    if (i === 1) {
      for (const t of [1, 7, 14, 21, 23.5]) {
        const h = data.flight[Math.round(t * data.fps)]
        const expected = h.toFixed(h < 10 ? 2 : 1)
        await page.evaluate((t) => {
          document.querySelector('video').currentTime = t
        }, t)
        await page.waitForFunction(
          (n) =>
            !document.querySelector('video').seeking &&
            document.querySelector('#meter').textContent.includes(n + ' m'),
          expected,
          { timeout: 3000 },
        )
        if (t === 14) await page.screenshot({ path: join(out, 'ascent.png') })
      }
      const jumpButtons = page.locator('#markers button')
      assert.equal(await jumpButtons.count(), 9)
      const frameAt = async (frame) =>
        page.waitForFunction(
          ({ frame, fps }) => {
            const v = document.querySelector('video')
            return (
              v.paused &&
              !v.seeking &&
              Math.floor(v.currentTime * fps) === frame &&
              document.querySelector('#counter').textContent === '#' + String(frame).padStart(3, '0')
            )
          },
          { frame, fps: data.fps },
          { timeout: 3000 },
        )
      evidence.jumps = []
      for (const [k, point] of data.marks.entries()) {
        await jumpButtons.nth(k).click()
        await frameAt(point.frame)
        assert.equal(await jumpButtons.nth(k).getAttribute('aria-pressed'), 'true')
        evidence.jumps.push(await page.locator('#meter').textContent())
        await page.locator('#before').click()
        await frameAt(point.frame - 1)
        await page.locator('#after').click()
        await frameAt(point.frame)
      }
      await page.screenshot({ path: join(out, 'at-height.png') })
    }
    evidence.videos.push({ file: item.src, ...detail })
    console.log('Played', item.src)
  }
  await photos.first().click()
  const slide = page.locator('#slide')
  for (const [i, p] of data.gallery.entries()) {
    if (i) await page.keyboard.press('ArrowRight')
    const detail = await page.locator('#full').evaluate(async (img) => {
      await img.decode()
      return [img.naturalWidth, img.naturalHeight, img.getAttribute('src')]
    })
    assert.deepEqual(detail, [3840, 1600, p.src])
    if (i === 0) {
      await page.locator('#full').click()
      assert.equal(await slide.evaluate((e) => e.scrollWidth), 3840)
      await page.locator('#full').click()
      assert.equal(await slide.evaluate((e) => e.scrollWidth), 1440)
    }
    evidence.photos.push(p.src)
  }
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('#full').getAttribute('src'), data.gallery[0].src)
  await page.keyboard.press('Escape')
  assert.equal(await slide.isVisible(), false)
  await page.setViewportSize({ width: 390, height: 844 })
  await playlist.nth(1).click()
  await page.waitForFunction(() => !document.querySelector('video').paused)
  await page.locator('#markers button').nth(2).click()
  await page.waitForFunction(() => !document.querySelector('video').seeking)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: join(out, 'mobile-steps.png') })
  await playlist.nth(4).click()
  await page.waitForFunction(() => !document.querySelector('video').paused)
  assert.ok(await page.locator('video').evaluate((v) => v.getBoundingClientRect().top >= -1))
  await page.locator('video').evaluate((f) => f.pause())
  await photos.nth(2).click()
  await page.locator('#next').click()
  await page.locator('#full').evaluate((img) => img.decode())
  assert.equal(await page.locator('#full').getAttribute('src'), data.gallery[3].src)
  await page.locator('#close').click()
  assert.deepEqual(errors, [])
  await writeFile(join(out, 'screen.json'), JSON.stringify(evidence, null, 2) + '\n')
  console.log(
    'PASS',
    evidence.hashes,
    'files',
    evidence.videos.length,
    'videos',
    evidence.photos.length,
    'photos',
    evidence.layouts.length,
    'layouts',
  )
} finally {
  await browser.close()
}
