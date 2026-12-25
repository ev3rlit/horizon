import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { parseWorld, cameraAt } from 'everlight-engine/core'
import { hash } from '../scripts/motion/tracks.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const root = process.env.INPUT ?? 'artifacts',
  out = process.env.OUT ?? 'artifacts/motion'
const dir = join(out, 'downloads')
await mkdir(dir, { recursive: true })
const read = (path) => readFile(path, 'utf8')
const html = await read(join(out, 'everlight-motion.ko.html'))
const meta = JSON.parse(await read(join(out, 'results.json')))
const reel = JSON.parse(await read(join(root, 'terrain-reel/results.json')))
const { fps, count, countPerShot, shots } = meta
assert.equal(meta.html, hash(html))
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
const frames = [],
  downloads = []
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1060 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  await page.route('**/*', (route) => {
    errors.push(route.request().url().slice(0, 200))
    return route.abort()
  })
  page.setDefaultTimeout(45000)
  const el = (id) => page.locator('#' + id)
  const press = (key) => page.keyboard.press(key)
  const snap = async (name) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(out, name + '.png'), fullPage: true })
  }
  const download = async (id, file) => {
    const wait = page.waitForEvent('download')
    await el(id).click()
    const result = await wait
    assert.equal(result.suggestedFilename(), file)
    const p = join(dir, file)
    await result.saveAs(p)
    return readFile(p)
  }
  await page.setContent(html, { timeout: 90000, waitUntil: 'domcontentloaded' })
  const supported = await page.evaluate(
    () => !!document.querySelector('video').canPlayType('video/mp4; codecs="avc1.640028"'),
  )
  assert.ok(supported, 'H.264 동영상을 재생할 수 있는 Chromium이 필요합니다.')
  await page.waitForFunction(() => document.querySelector('video').readyState >= 2)
  const dimensions = await page.evaluate(() => {
    const v = document.querySelector('video')
    return [v.videoWidth, v.videoHeight, v.duration]
  })
  assert.deepEqual(dimensions, [meta.width, meta.height, count / fps])
  assert.deepEqual(errors, [])
  // The media clock can move before a decoded frame reaches the compositor.
  // Check the presentation timestamp separately for each seek.
  await page.evaluate(() => {
    const video = document.querySelector('video')
    window.presented = 0
    const record = (_, info) => {
      window.presented = info.mediaTime
      video.requestVideoFrameCallback(record)
    }
    video.requestVideoFrameCallback(record)
  })
  const pad = (i) => String(i).padStart(3, '0')
  const ready = async (i) => {
    await page.waitForFunction(
      ({ n, rate, last }) => {
        const v = document.querySelector('video')
        return (
          !v.seeking &&
          v.paused &&
          v.readyState >= 2 &&
          Math.min(last, Math.floor(v.currentTime * rate + 1e-5)) === n
        )
      },
      { n: i, rate: fps, last: count - 1 },
    )
    const shot = shots[Math.floor(i / countPerShot)]
    assert.equal(await el('time').inputValue(), String(i))
    assert.equal(await el('frame').textContent(), '#' + pad(shot.first + (i % countPerShot)))
    assert.equal(await page.locator('#marks .pin').count(), 3)
  }
  for (let k = 0; k < shots.length; k++) {
    const { first, id, translationOnly, actual } = shots[k]
    const world = parseWorld(await read('examples/studio/worlds/' + id + '.json'))
    await press(String(k + 1))
    const start = k * countPerShot
    for (const local of [0, reel.shots[k].control.frame - first, countPerShot - 1]) {
      const i = start + local
      if (local) await el('time').fill(String(i))
      await ready(i)
      await page.waitForFunction(({ index, fps }) => Math.round(window.presented * fps) === index, {
        index: i,
        fps,
      })
      const presented = await page.evaluate(() => window.presented)
      const png = Buffer.from(
        await page.evaluate(() => {
          const v = document.querySelector('video'),
            c = document.createElement('canvas')
          c.width = v.videoWidth
          c.height = v.videoHeight
          c.getContext('2d').drawImage(v, 0, 0)
          return c.toDataURL().split(',')[1]
        }),
        'base64',
      )
      const raw = await readFile(join(root, 'terrain-reel', String(i).padStart(4, '0') + '.png'))
      const delta = measureRGB(raw, png)
      // H.264 4:2:0 is lossy. These reject blank or unrelated images.
      assert.ok(delta.mean < 8 && delta.p99 < 38, JSON.stringify(delta))
      frames.push({
        index: i,
        frame: first + local,
        presented,
        sha256: hash(raw),
        decoded: hash(png),
        ...delta,
      })
    }
    for (let j = 0; j < 3; j++) {
      const row = el('figures').locator('tr').nth(j).locator('td')
      assert.equal(await row.nth(2).textContent(), actual[j].toFixed(2) + ' px')
      assert.equal(await row.nth(3).textContent(), translationOnly[j].toFixed(2) + ' px')
    }
    const frame = first + countPerShot - 1
    await snap('motion-0' + (k + 1))
    const file = 'Everlight-' + id + '-' + pad(frame) + '.json'
    const bytes = await download('world', file)
    const doc = parseWorld(bytes.toString('utf8'))
    const mark = doc.bookmarks.pop()
    assert.deepEqual(doc, world)
    assert.equal(mark.frame, frame)
    assert.deepEqual(
      { eye: mark.eye, target: mark.target, fov: mark.fov },
      cameraAt(world.camera, frame / fps),
    )
    assert.equal(
      await el('command').textContent(),
      'npm run player -- --open=./' + file + ' --bookmark=' + mark.id + ' --gate',
    )
    downloads.push({ id, file, frame, bookmark: mark.id, sha256: hash(bytes) })
    console.log(id, frame, 'export matches camera and source')
  }
  await el('next').click()
  await ready(count - 1)
  await el('prev').click()
  await ready(count - 2)
  await press('Shift+ArrowLeft')
  await ready(count - 2 - fps)
  await press('m')
  assert.ok(await el('marks').isHidden())
  await el('pins').click()
  assert.ok(await el('marks').isVisible())
  await page.locator('#shots button').first().click()
  await ready(0)
  await el('rate').selectOption('.5')
  await el('play').click()
  await page.waitForFunction(() => Number(document.getElementById('time').value) >= 8)
  await el('play').click()
  assert.ok(await page.evaluate(() => document.querySelector('video').paused))
  assert.ok(Number(await el('time').inputValue()) >= 8)
  await el('time').fill('95')
  await ready(95)
  for (const width of [1280, 1024, 768, 440, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    await snap('width-' + width)
  }
  assert.equal(hash(await download('save', 'Everlight-terrain.mp4')), meta.mp4)
  assert.deepEqual(errors, [])
  await writeFile(
    join(out, 'checks.json'),
    JSON.stringify({ browser: browser.version(), downloads, frames }, null, 2) + '\n',
  )
  console.log('Verified motion controls,', frames.length, 'samples and', downloads.length, 'exports')
} finally {
  await browser.close()
}
