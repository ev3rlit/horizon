import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile, writeFile } from 'node:fs/promises'
import { hash } from '../scripts/alpine-audit.mjs'
const root = resolve(process.env.OUT ?? 'artifacts/alpine')
const read = (p) => readFile(resolve(root, p))
const metadata = JSON.parse(await read('verification.json'))
const file = resolve(root, 'compare.ko.html')
const bytes = await readFile(file)
assert.equal(bytes.length, metadata.bytes)
assert.equal(hash(bytes), metadata.sha256)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
try {
  const viewport = { width: 1440, height: 1060 }
  const page = await browser.newPage({ viewport, offline: true })
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 160))
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  await page.goto(pathToFileURL(file).href)
  const el = (id) => page.locator('#' + id)
  await el('title').waitFor()
  const checkedPictures = await page.evaluate(async () => {
    const digests = {}
    for (const [key, url] of Object.entries(
      JSON.parse(document.getElementById('payload').textContent).pictures,
    )) {
      const data = Uint8Array.from(atob(url.split(',')[1]), (x) => x.charCodeAt(0))
      const out = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
      digests[key] = Array.from(out, (n) => n.toString(16).padStart(2, '0')).join('')
    }
    return digests
  })
  assert.deepEqual(
    checkedPictures,
    Object.fromEntries(Object.entries(metadata.catalog).map(([k, v]) => [k, v.sha256])),
  )
  const wait = () => page.evaluate(() => Promise.all([...document.images].map((img) => img.decode())))
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await wait()
  await fits()
  const capture = (name) => page.screenshot({ path: resolve(root, name + '.png') })
  await capture('desktop')
  const size = await el('wipe').boundingBox()
  await page.mouse.click(size.x + size.width * 0.78, size.y + size.height * 0.5)
  assert.ok(Math.abs(+(await el('wipe').inputValue()) - 78) <= 2)
  await el('wipe').press('Home')
  assert.equal(await el('wipe').inputValue(), '0')
  await el('wipe').press('End')
  assert.equal(await el('wipe').inputValue(), '100')
  await el('fit').click()
  assert.equal(await el('wipe').inputValue(), '42')
  await el('zoom').click()
  assert.equal(await el('zoom').getAttribute('aria-pressed'), 'true')
  await el('fit').click()
  const tabs = page.locator('#nav button')
  assert.equal(await tabs.count(), 6)
  let checked = 0
  const shown = new Set()
  for (let t = 0; t < (await tabs.count()); t++) {
    await tabs.nth(t).click()
    const count = await page.locator('#place option').count()
    for (let i = 0; i < count; i++) {
      if (i) await el('next').click()
      await wait()
      const title = await el('title').innerText()
      assert.equal(title, await page.locator('#place option:checked').textContent())
      const side = await el('sweep').isHidden()
      if (!side) {
        const original = await el('first').inputValue()
        await el('swap').click()
        assert.equal(await el('second').inputValue(), original)
        await el('swap').click()
        const total = await page.locator('#first option').count()
        for (let n = 0; n < total; n++) {
          await el('first').selectOption({ index: n })
          await wait()
          const key = await page.evaluate(() => {
            const img = document.getElementById('left')
            if (img.naturalWidth < 480 || img.naturalHeight < 200) throw Error('broken preview')
            return Object.keys(pictures).find((k) => pictures[k] === img.src)
          })
          assert.ok(metadata.catalog[key], title)
          shown.add(key)
        }
        await el('first').selectOption(original)
      } else {
        const keys = await page.evaluate(() =>
          [...document.images].map((img) => Object.keys(pictures).find((k) => pictures[k] === img.src)),
        )
        for (const k of keys) {
          assert.ok(metadata.catalog[k])
          shown.add(k)
        }
      }
      checked++
    }
  }
  assert.equal(checked, metadata.pages)
  await page.setViewportSize({ width: 390, height: 844 })
  for (let i = 0; i < 6; i++) {
    await tabs.nth(i).click()
    await wait()
    await fits()
    if (!i) {
      await el('place').selectOption('1')
      await el('first').selectOption('trace')
      await wait()
      await capture('mobile')
    }
  }
  // Two visually identical previews can share a digest.
  const seen = new Set([...shown].map((k) => metadata.catalog[k].sha256))
  assert.deepEqual(seen, new Set(Object.values(checkedPictures)))
  assert.deepEqual(errors, [])
  const result = {
    pages: checked,
    images: Object.keys(checkedPictures).length,
    hash: metadata.sha256,
    offline: true,
    layouts: [viewport, { width: 390, height: 844 }],
  }
  await writeFile(resolve(root, 'viewer-test.json'), JSON.stringify(result, null, 2) + '\n')
  console.log('verified offline comparison', result)
} finally {
  await browser.close()
}
