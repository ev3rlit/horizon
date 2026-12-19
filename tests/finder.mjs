// Exercise a single-file finder with the network disabled. Drive the same
// download and decoding paths used by an artist, including private input.
import { chromium } from 'playwright'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { parseWorld } from 'everlight-engine/core'
import { sha, json } from '../scripts/sequence/store.mjs'

const dir = resolve(process.env.OUT ?? 'artifacts/finder')
const out = join(dir, 'downloads')
const report = JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'))
const { photos } = JSON.parse(await readFile('docs/references/terrain.json', 'utf8'))
const extended = report.views.some((v) => v.type === 'flight')
const input = join(dir, 'everlight-finder.ko.html')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
const evidence = { html: report.html, browser: browser.version(), sizes: [], samples: [], exports: [] }
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    offline: true,
    acceptDownloads: true,
  })
  page.setDefaultTimeout(45000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 220))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url().slice(0, 180))
  })
  const html = await readFile(input, 'utf8')
  assert.equal(sha(html), report.html)
  await page.setContent(html, { waitUntil: 'load', timeout: 150000 })
  if (errors.length) assert.deepEqual(errors, [])
  const $ = (id) => page.locator('#' + id)
  async function visible(serial) {
    await page.waitForFunction(
      (id) =>
        document.querySelector('#photoId').textContent === id &&
        document.querySelector('#hits button[aria-pressed=true]') &&
        document.querySelector('#ref').naturalWidth > 0,
      serial.toUpperCase(),
    )
    assert.equal(await $('hits').locator('button').count(), 5)
    assert.equal(await $('warning').isVisible(), false)
  }
  await visible('lava-01')
  async function size(width, dialog = false) {
    const height = width < 1000 ? 851 : 900
    await page.setViewportSize({ width, height })
    await page.evaluate(() => document.fonts.ready)
    const bounds = await page.evaluate((d) => {
      const rect = document.querySelector(d ? 'dialog[open]' : 'main').getBoundingClientRect()
      const overflow = Array.from(
        document.querySelectorAll(
          d
            ? 'dialog[open] h2,dialog[open] button,dialog[open] p'
            : 'header h1,header button,.actions button,.row .tag,.blend,.filters h2',
        ),
      )
        .filter((v) => v.clientWidth && v.scrollWidth > v.clientWidth + 1)
        .map((v) => v.id || v.textContent)
      return {
        w: document.documentElement.scrollWidth,
        h: document.body.scrollHeight,
        left: rect.left,
        right: rect.right,
        overflow,
      }
    }, dialog)
    assert.ok(
      bounds.w <= width && bounds.left >= -1 && bounds.right <= width + 1,
      JSON.stringify({ width, bounds }),
    )
    assert.deepEqual(bounds.overflow, [], String(width))
    if (!dialog) evidence.sizes.push({ width, height, ...bounds })
  }
  async function snapshot(name) {
    await page.evaluate(() =>
      Promise.all(
        [...document.images].filter((img) => img.src && img.clientWidth).map((img) => img.decode()),
      ),
    )
    await page.screenshot({ path: join(dir, name + '.png'), fullPage: true })
  }
  for (const width of [
    320, 375, 390, 480, 490, 491, 600, 630, 631, 720, 820, 970, 971, 1024, 1180, 1280, 1440, 1920,
  ]) {
    await size(width)
    if ([375, 1024, 1440].includes(width)) await snapshot('finder-' + width)
  }
  const seen = []
  assert.equal(await $('back').isDisabled(), true)
  for (let start = 0; start < report.views.length; start += 5) {
    const keys = await $('hits')
      .locator('button')
      .evaluateAll((buttons) => buttons.map((b) => b.dataset.key))
    assert.equal(keys.length, Math.min(5, report.views.length - start))
    seen.push(...keys)
    if (start + 5 < report.views.length) await $('next').click()
  }
  assert.deepEqual(seen.toSorted(), report.views.map((v) => v.key).toSorted())
  assert.equal(await $('next').isDisabled(), true)
  await page.setViewportSize({ width: 320, height: 850 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  await page.setViewportSize({ width: 1440, height: 900 })
  while (await $('back').isEnabled()) await $('back').click()
  assert.equal(seen[0], await $('hits').locator('button').first().getAttribute('data-key'))
  evidence.browsed = seen.length
  await $('photo').click()
  assert.equal(await $('source').isVisible(), true)
  await page.keyboard.press('Escape')
  await $('reveal').click()
  await page.keyboard.press('End')
  assert.equal(await $('wipe').locator('input').inputValue(), '100')
  await $('wipe')
    .locator('input')
    .evaluate((input) => {
      input.value = '43'
      input.dispatchEvent(new Event('input'))
    })
  assert.equal(await $('wipe').evaluate((d) => d.style.getPropertyValue('--position')), '43%')
  await snapshot('finder-wipe')
  await page.keyboard.press('Escape')
  for (const id of ['why', 'about']) {
    await $(id).click()
    assert.match(await $('notices').innerText(), /Copernicus WorldDEM-30/)
    await page.keyboard.press('Escape')
  }
  const loadPhoto = async (serial) => {
    const category = serial.split('-')[0]
    if ((await $('group').inputValue()) !== category) await $('group').selectOption(category)
    if (serial.toUpperCase() !== (await $('photoId').textContent()))
      await $('thumbs')
        .locator('[data-id="' + serial + '"]')
        .click()
    await visible(serial)
  }
  const first = () => $('hits').locator('button[aria-pressed=true]').getAttribute('data-key')
  const exportFile = async (serial, reason = 'catalogue') => {
    const key = await first()
    const scene = report.views.find((v) => v.key === key)
    assert.ok(scene)
    assert.equal(await $('scene').textContent(), scene.label)
    const name = 'Everlight-' + (serial ?? 'photo') + '-' + scene.key + '.json'
    const take = page.waitForEvent('download')
    if (reason === 'dialog') {
      await $('run').click()
      assert.equal(
        await $('studio').innerText(),
        'npm start -- --open=./' + name + ' --bookmark=finder --gate',
      )
      assert.equal(
        await $('player').innerText(),
        'npm run player -- --open=./' + name + ' --bookmark=finder --gate',
      )
      for (const w of [375, 1440]) await size(w, true)
      await $('again').click()
      await page.keyboard.press('Escape')
    } else await $('save').click()
    const download = await take
    assert.equal(download.suggestedFilename(), name)
    const path = join(out, name)
    await download.saveAs(path)
    const text = await readFile(path, 'utf8')
    const doc = parseWorld(text)
    assert.doesNotMatch(text, /personal-picture|data:image|file:\/\/|blob:|\/workspace\//i)
    const mark = doc.bookmarks.shift()
    assert.ok(mark.id === 'finder' && mark.frame === scene.frame)
    assert.equal(mark.reference, serial)
    assert.deepEqual(mark.eye, scene.pose.eye)
    assert.deepEqual(mark.target, scene.pose.target)
    assert.equal(mark.fov, scene.pose.fov)
    assert.equal(sha(json(doc)), report.worlds[scene.world].hash)
    const entry = {
      reason,
      serial,
      name,
      hash: sha(text),
      key,
      frame: mark.frame,
      type: scene.type,
      region: scene.region,
    }
    return entry
  }
  const press = async (id, key) => {
    await $(id).focus()
    await page.keyboard.press(key)
  }
  const initial = await first()
  const score = await $('rank').textContent()
  await press('blend', 'End')
  assert.equal(await $('weight').textContent(), '100%')
  await press('blend', 'Home')
  assert.equal(await $('weight').textContent(), '0%')
  await $('blend').evaluate((el) => {
    el.value = '40'
    el.dispatchEvent(new Event('input'))
  })
  assert.equal(await first(), initial)
  await press('offset', 'End')
  assert.notEqual(await $('rank').textContent(), score)
  await press('offset', 'Home')
  assert.notEqual(await $('rank').textContent(), score)
  await $('offset').evaluate((el) => {
    el.value = '50'
    el.dispatchEvent(new Event('input'))
  })
  assert.equal(await $('rank').textContent(), score)
  for (const photo of photos) {
    await loadPhoto(photo.serial)
    const href = await $('credit')
      .locator('a')
      .evaluateAll((links) => links.map((a) => a.getAttribute('href')))
    assert.deepEqual(href, [photo.file, photo.licenseURL])
    const info = await exportFile(photo.serial)
    evidence.exports.push(info)
    if (evidence.exports.length % 12 === 0) console.log('Checked', evidence.exports.length, photo.serial)
  }
  const cases = extended
    ? [
        ['lava-01', 'walk'],
        ['shore-05', 'vista'],
        ['glacier-04', 'flight'],
      ]
    : [['shore-05', 'vista']]
  for (const [serial, type] of cases) {
    await loadPhoto(serial)
    await $('type').selectOption(type)
    await snapshot('finder-' + type)
    const info = await exportFile(serial, 'dialog')
    assert.equal(info.type, type)
    evidence.samples.push(info)
    await $('hits').locator('button').nth(3).click()
    const other = await exportFile(serial, 'alternate')
    assert.notEqual(other.key, info.key)
    evidence.samples.push(other)
  }
  await $('type').selectOption('all')
  const original = join(process.env.LOCATIONS ?? 'artifacts/locations', '02-02.png')
  const buffer = await readFile(original)
  await $('local').setInputFiles({ name: 'personal-picture.png', mimeType: 'image/png', buffer })
  await visible('LOCAL')
  assert.equal(await first(), 'v02-02')
  assert.equal(await $('offset').isDisabled(), true)
  assert.equal((await $('rank').textContent()).includes('거리 0.000'), true)
  const local = await exportFile(undefined, 'local')
  evidence.samples.push(local)
  await snapshot('finder-local')
  await $('local').setInputFiles({
    name: 'not-a-picture.png',
    mimeType: 'image/png',
    buffer: Buffer.from('wrong file'),
  })
  await $('warning').waitFor()
  assert.equal(await first(), local.key)
  await loadPhoto('river-08')
  await snapshot('finder-river')
  assert.deepEqual(errors, [])
  assert.equal(evidence.exports.length, 156)
  await writeFile(join(dir, 'checks.json'), json(evidence))
  console.log(
    'PASS',
    evidence.sizes.length,
    'widths,',
    evidence.exports.length,
    'catalogue and',
    evidence.samples.length,
    'additional downloads',
  )
} finally {
  await browser.close()
}
