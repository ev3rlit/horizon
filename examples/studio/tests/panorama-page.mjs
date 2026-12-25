import { chromium } from 'playwright'
import { resolve, join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { parseWorld, FlyCamera } from 'everlight-engine/core'
import { compare } from '../../../tests/pixels.mjs'

const out = resolve(process.env.OUT ?? 'artifacts/panorama')
const saved = join(out, 'downloads')
const { shots } = JSON.parse(await readFile(join(out, 'capture.json'), 'utf8'))
const { results } = JSON.parse(await readFile(join(out, 'results.json'), 'utf8'))
const digest = (data) => createHash('sha256').update(data).digest('hex')
const report = []
await mkdir(saved, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1532, height: 1080 }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(45000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 240))
  })
  await page.route(/^https?:/, (route) => {
    errors.push(route.request().url())
    return route.abort()
  })
  const el = (id) => page.locator('#' + id)
  const press = (key) => page.keyboard.press(key)
  const download = async (id, filename) => {
    const ready = page.waitForEvent('download')
    await el(id).click()
    const file = await ready
    assert.equal(file.suggestedFilename(), filename)
    const path = join(saved, filename)
    await file.saveAs(path)
    return readFile(path)
  }
  const canvas = () =>
    el('view')
      .evaluate((v) => v.toDataURL())
      .then((url) => Buffer.from(url.split(',')[1], 'base64'))
  const ready = () =>
    page.waitForFunction(
      () =>
        document.querySelector('#surface').getAttribute('aria-busy') === 'false' &&
        document.querySelector('#view').width === 1440,
    )
  const snapshot = async (name) => {
    await page.evaluate(() =>
      Promise.all(
        Array.from(document.images)
          .filter((el) => el.src)
          .map((img) => img.decode()),
      ),
    )
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(out, name + '.png'), fullPage: true })
  }
  const html = await readFile(join(out, 'everlight-panorama.ko.html'), 'utf8')
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 60000 })
  assert.deepEqual(errors, [])
  await ready()
  const buttons = page.locator('#strip button')
  assert.equal(await buttons.count(), shots.length)
  for (const [i, { number, world, mark }] of shots.entries()) {
    if (i > 0) {
      await buttons.nth(i).click()
      await ready()
    }
    assert.equal(await el('name').textContent(), mark.label)
    assert.ok(await buttons.nth(i).getAttribute('aria-current'))
    const png = await canvas()
    const delta = compare(await readFile(join(out, number + '-view.png')), png)
    await snapshot('panorama-' + number)
    const jpeg = await download('jpeg', 'Everlight-360-' + number + '.jpg')
    assert.equal(digest(jpeg), results[i].panorama)
    assert.ok(jpeg.includes('GPano:ProjectionType="equirectangular"'))
    const start = new FlyCamera(mark)
    if (await el('compare').isVisible()) {
      await press('c')
      await el('reference').waitFor()
      assert.ok((await el('subject').textContent()).startsWith(mark.reference.toUpperCase()))
      assert.match(await el('source').getAttribute('href'), /^https:\/\/commons\.wikimedia\.org\//)
      await snapshot('reference-' + number)
      await press('Escape')
    }
    await press('Shift+ArrowRight')
    await press(start.pitch > 0.9 ? 'ArrowDown' : 'ArrowUp')
    await press(mark.fov > 108 ? '+' : '-')
    await page.waitForFunction(
      (heading) => document.querySelector('#heading').textContent !== heading,
      (((((start.yaw * 180) / Math.PI) % 360) + 360) % 360).toFixed(1).padStart(5, '0') + '°',
    )
    await ready()
    const rotated = await canvas()
    assert.notEqual(digest(rotated), digest(png))
    await writeFile(join(saved, number + '-rotated.png'), rotated)
    if (world.bookmarks.length < 64) {
      const file = 'Everlight-panorama-' + number + '.json'
      const bytes = await download('save', file)
      const doc = parseWorld(bytes.toString('utf8'))
      const added = doc.bookmarks.pop()
      assert.deepEqual(doc, world)
      assert.equal(added.frame, mark.frame)
      assert.deepEqual(added.eye, mark.eye)
      assert.equal(added.reference, mark.reference)
      const pose = new FlyCamera(added)
      assert.ok(Math.abs(Math.cos(pose.yaw - start.yaw - Math.PI / 18) - 1) < 1e-9)
      const expected = Math.max(
        -1.56,
        Math.min(1.56, start.pitch + (Math.PI / 90) * (start.pitch > 0.9 ? -1 : 1)),
      )
      assert.ok(Math.abs(pose.pitch - expected) < 1e-8)
      assert.equal(pose.fov, mark.fov + (mark.fov > 108 ? -2 : 2))
      assert.ok((await el('command').textContent()).includes('--bookmark=' + added.id))
      if (!i) await snapshot('export')
      report.push({
        number,
        file,
        id: added.id,
        frame: added.frame,
        sha256: digest(bytes),
        preview: digest(rotated),
        delta,
      })
      await press('Escape')
    }
    await press('r')
    await page.waitForFunction(
      (fov) => parseFloat(document.querySelector('#fov').textContent) === fov,
      Number(mark.fov.toFixed(1)),
    )
    await ready()
    compare(await canvas(), png)
    assert.deepEqual(errors, [])
    console.log(number, mark.id, 'decoded · rotated · restored', delta.mean)
  }
  // A drag and a wheel change are distinct operations from keyboard navigation.
  const initial = await canvas()
  const box = await el('view').boundingBox()
  const before = await el('fov').textContent()
  await page.mouse.move(box.x + 600, box.y + 270)
  await page.mouse.down()
  await page.mouse.move(box.x + 420, box.y + 310, { steps: 4 })
  await page.mouse.up()
  await ready()
  assert.notEqual(digest(await canvas()), digest(initial))
  await page.mouse.wheel(0, parseFloat(before) < 108 ? 100 : -100)
  await page.waitForFunction((v) => document.querySelector('#fov').textContent !== v, before)
  await press('f')
  await el('leave').waitFor()
  await press('Escape')
  await el('leave').waitFor({ state: 'hidden' })
  await el('guide').click()
  await el('info').waitFor()
  await press('Escape')
  await press('1')
  await ready()
  if (shots.length > 1) {
    const last = shots.at(-1)
    await page.evaluate((number) => {
      location.hash = number
    }, last.number)
    await page.waitForFunction(
      (name) => document.getElementById('name').textContent === name,
      last.mark.label,
    )
    await ready()
    assert.equal(await buttons.last().getAttribute('aria-current'), 'true')
    await press('1')
    await ready()
  }
  for (const [width, height] of [
    [1440, 900],
    [1024, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(
      () =>
        document.getElementById('view').width ===
        12 * Math.round(document.getElementById('view').clientWidth / 12),
    )
    await snapshot('width-' + width)
  }
  assert.deepEqual(errors, [])
  await writeFile(
    join(out, 'checks.json'),
    JSON.stringify({ browser: browser.version(), report }, null, 2) + '\n',
  )
  console.log('Offline panorama viewer passed', report.length, 'exports')
} finally {
  await browser.close()
}
