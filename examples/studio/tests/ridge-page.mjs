import { chromium } from 'playwright'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { parseWorld } from 'everlight-engine/core'
import { json, sha } from '../scripts/sequence/store.mjs'

const out = resolve(process.env.OUT ?? 'artifacts/ridge')
const dest = join(out, 'downloads')
const input = join(out, 'everlight-ridge.ko.html')
const report = JSON.parse(await readFile(join(out, 'results.json')))
assert.equal(sha(await readFile(input)), report.html)
await mkdir(dest, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
const audit = { html: report.html, browser: browser.version(), samples: [], widths: [] }
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    offline: true,
    acceptDownloads: true,
  })
  const errors = []
  page.setDefaultTimeout(45000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text().slice(0, 280))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url().slice(0, 150))
  })
  await page.setContent(await readFile(input, 'utf8'), { waitUntil: 'load', timeout: 150000 })
  assert.deepEqual(errors, [])
  const $ = (id) => page.locator('#' + id)
  async function ready() {
    await page.locator('#choices button[aria-pressed=true]').waitFor()
    assert.equal(await $('choices').locator('button').count(), 5)
    assert.equal(await $('save').isEnabled(), true)
    assert.deepEqual(errors, [])
  }
  async function download(tag, serial) {
    const [file] = await Promise.all([page.waitForEvent('download'), $('save').click()])
    assert.equal(file.suggestedFilename(), 'everlight-ridge-' + (serial ?? 'local') + '.json')
    const path = join(dest, tag + '.json')
    await file.saveAs(path)
    const text = await readFile(path, 'utf8')
    const w = parseWorld(text)
    const mark = w.bookmarks[0]
    assert.equal(mark.id, 'ridge')
    assert.equal(mark.reference, serial)
    const site = report.sites.find((s) => s.site.endsWith(w.terrain.elevation.id))
    const original = parseWorld(await readFile('examples/studio/worlds/' + site.site + '.json', 'utf8'))
    assert.deepEqual({ ...w, bookmarks: w.bookmarks.slice(1) }, original)
    const entry = { tag, site: site.site, sha: sha(text), stop: mark }
    audit.samples.push(entry)
    return entry
  }
  async function size(width, dialog = false) {
    await page.setViewportSize({ width, height: width < 1000 ? 850 : 900 })
    await page.evaluate(() => document.fonts.ready)
    const bounds = await page.evaluate((dialog) => {
      const r = document.querySelector(dialog ? 'dialog[open]' : 'main').getBoundingClientRect()
      const nodes = document.querySelectorAll(
        dialog
          ? 'dialog[open] h2, dialog[open] button, dialog[open] pre'
          : 'header h1,header button,button,.row label',
      )
      const overflow = [...nodes]
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
        .map((o) => o.id || o.textContent.slice(0, 40))
      return {
        left: r.left,
        right: r.right,
        width: document.documentElement.scrollWidth,
        height: document.body.scrollHeight,
        overflow,
      }
    }, dialog)
    assert.ok(
      bounds.width <= width && bounds.left >= -1 && bounds.right <= width + 1,
      JSON.stringify({ width, bounds }),
    )
    assert.deepEqual(bounds.overflow, [], JSON.stringify({ width, bounds }))
    audit.widths.push({ width, dialog, ...bounds })
  }
  await ready()
  assert.equal(await $('photos').locator('option').count(), 157)
  assert.equal(await $('sources').locator('p').count(), 156)
  const shot = (path) => page.screenshot({ path: join(out, path + '.png'), fullPage: true })
  await shot('wide')
  for (const width of [
    320, 360, 375, 412, 498, 620, 680, 681, 750, 840, 955, 956, 1024, 1130, 1180, 1280, 1440, 1920,
  ]) {
    await size(width)
    if ([375, 1024].includes(width)) await shot('view-' + width)
  }
  await size(1440)
  await $('help').click()
  await page.locator('#guide details summary').first().click()
  assert.equal(await page.locator('#sources a').count(), 312)
  await size(375, true)
  await page.keyboard.press('Escape')
  await size(1440)
  for (const g of report.guides) {
    await page.locator('[data-ref="' + g.ref + '"]').click()
    await page.waitForFunction(
      (ref) => document.getElementById('photoId').textContent === ref,
      g.ref.toUpperCase(),
    )
    await ready()
    assert.equal(await $('pins').locator('circle').count(), g.count)
    assert.equal(await $('testPins').locator('circle').count(), g.withheld)
    assert.match(await $('rms').innerText(), new RegExp(g.rmse.toFixed(2)))
    assert.match(await $('holdout').innerText(), new RegExp(g.unseen.toFixed(2)))
    assert.equal(await $('compare').isVisible(), report.captures)
    const item = await download(g.ref, g.ref)
    assert.ok(Math.abs(item.stop.fov - g.fov) < 0.00001)
    assert.equal(item.site, g.site)
    console.log(g.ref, g.label, item.sha.slice(0, 12), g.world.slice(0, 12))
    if (report.captures) {
      await $('compare').click()
      await page.waitForFunction(() => document.querySelector('#render').naturalWidth === 1920)
      await $('marks').uncheck()
      await $('overlay').uncheck()
      await $('wipe').fill('54')
      await shot(g.ref + '-pair')
      await $('compare').click()
      await $('marks').check()
      await $('overlay').check()
    }
    await $('checks').check()
    await shot(g.ref + '-verification')
    await $('site').selectOption('')
    await ready()
    assert.match(await $('count').innerText(), /113/)
    const alternate = await download(g.ref + '-anywhere', g.ref)
    assert.equal(alternate.site, g.first)
  }
  await $('launch').click()
  assert.match(await $('command').innerText(), /--bookmark=ridge/)
  await size(375, true)
  await page.keyboard.press('Escape')
  await size(1440)
  await $('choices').locator('button').nth(2).click()
  const base = await download('alternate', 'grass-09')
  await $('yaw').fill('4')
  await $('fov').fill('41')
  await $('pitch').fill('-7')
  const adjusted = await download('adjusted', 'grass-09')
  assert.notDeepEqual(adjusted.stop.target, base.stop.target)
  assert.equal(adjusted.stop.fov, 41)
  await $('auto').click()
  assert.equal((await download('restored', 'grass-09')).sha, base.sha)
  await $('offset').fill('64')
  assert.ok(await $('save').isDisabled())
  await $('reset').click()
  await ready()
  await $('photos').selectOption('fold-01')
  await page.waitForFunction(() => document.querySelector('#photoId').textContent === 'FOLD-01')
  assert.ok(await $('fit').isDisabled())
  await $('local').setInputFiles({
    name: 'not-a-photo.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('not a JPEG'),
  })
  await $('error').waitFor()
  assert.equal(await $('photos').inputValue(), 'fold-01')
  const local = await readFile('examples/studio/assets/references/shore-02.jpg')
  await $('local').setInputFiles({ name: 'private-921.jpg', mimeType: 'image/jpeg', buffer: local })
  await page.waitForFunction(() => document.querySelector('#photoId').textContent === '내 사진')
  await $('offset').fill('42')
  const rect = await $('canvas').boundingBox()
  const marks = JSON.parse(await readFile('examples/studio/scripts/ridge/guides.json'))[0].samples
  for (const [k, [x, y]] of marks.entries())
    if (k % 2 === 0)
      await page.mouse.click(
        rect.x + (rect.width * x) / 960,
        rect.y + (rect.height * (y - 171 * 0.42)) / 400,
      )
  const first = $('pins').locator('circle').first()
  assert.equal(await $('pins').locator('circle').count(), Math.ceil(marks.length / 2))
  const old = +(await first.getAttribute('cx'))
  await first.press('ArrowRight')
  assert.equal(+(await first.getAttribute('cx')), old + 1)
  await first.press('Delete')
  assert.equal(await $('pins').locator('circle').count(), Math.ceil(marks.length / 2) - 1)
  await $('undo').click()
  await $('undo').click()
  const box = await first.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 26, box.y + 6, { steps: 3 })
  await page.mouse.up()
  assert.ok(+(await first.getAttribute('cx')) > old + 3)
  await $('undo').click()
  await $('fit').click()
  await ready()
  const localEntry = await download('local')
  assert.equal(localEntry.site, '04-stokksnes')
  assert.ok(!(await readFile(join(dest, 'local.json'), 'utf8')).includes('private-921'))
  await shot('local')
  await $('empty').click()
  assert.ok(await $('save').isDisabled())
  await $('undo').click()
  await $('lenses').selectOption('32,56')
  await ready()
  await $('empty').click()
  for (let i = 1; i <= 7; i++)
    await page.mouse.click(rect.x + (rect.width * i) / 8, rect.y + rect.height * 0.5)
  await $('fit').click()
  await ready()
  await $('ambiguous').waitFor()
  assert.match(await $('ambiguous').innerText(), /다른 렌즈/)
  audit.warning = await $('ambiguous').innerText()
  assert.deepEqual(errors, [])
  await writeFile(join(out, 'checks.json'), json(audit))
  console.log('Checked', audit.widths.length, 'layouts,', audit.samples.length, 'downloads')
} finally {
  await browser.close()
}
