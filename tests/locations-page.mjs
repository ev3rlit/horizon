import { chromium } from 'playwright'
import { resolve, join } from 'node:path'
import { readFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { parseWorld } from 'everlight-engine/core'

const out = resolve(process.env.OUT ?? 'artifacts/locations')
const html = await readFile(join(out, 'everlight-locations.ko.html'), 'utf8')
const { entries } = JSON.parse(await readFile(join(out, 'results.json'), 'utf8'))
const { photos, groups } = JSON.parse(await readFile('docs/references/terrain.json', 'utf8'))
const saved = join(out, 'downloads')
await mkdir(saved, { recursive: true })
const serial = (i) => String(i + 1).padStart(2, '0')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 1010 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 256))
  })
  await page.route(/^https?:/, (route) => {
    errors.push(route.request().url())
    return route.abort()
  })
  await page.evaluate(() => {
    location.hash = '#01-01'
  })
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 60000 })
  assert.deepEqual(errors, [])
  const el = (id) => page.locator('#' + id)
  const nav = page.locator('nav button')
  const strip = page.locator('#strip button')
  const pins = page.locator('#pins button')
  const decode = () =>
    page.evaluate(() =>
      Promise.all([...document.images].filter((img) => img.src).map((img) => img.decode())),
    )
  const fit = async () => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.equal(
      await page.evaluate(() =>
        [...document.querySelectorAll('nav button, h1, code, samp')].every(
          (n) => n.scrollWidth <= n.clientWidth + 1,
        ),
      ),
      true,
    )
  }
  const shot = async (name) => {
    await decode()
    await fit()
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: join(out, name + '.png'), fullPage: true })
  }
  assert.equal(await nav.count(), entries.length)
  let total = 0
  for (const [i, entry] of entries.entries()) {
    const name = 'Everlight-field-' + serial(i) + '.json'
    const world = parseWorld(entry.text)
    assert.equal(world.name, entry.name)
    await nav.nth(i).click()
    assert.equal(await nav.nth(i).getAttribute('aria-current'), 'true')
    assert.equal(await strip.count(), world.bookmarks.length)
    await decode()
    await shot('locations-' + serial(i))
    for (const [j, mark] of world.bookmarks.entries()) {
      const item = entry.shots[j]
      assert.equal(item.id, mark.id)
      assert.equal(item.frame, mark.frame)
      assert.deepEqual(item.pose.eye, mark.eye)
      assert.equal(item.pose.fov, mark.fov)
      if (item.png) {
        const buffer = await readFile(join(out, item.png.name))
        assert.equal(createHash('sha256').update(buffer).digest('hex'), item.png.sha256)
      }
      await strip.nth(j).click()
      await el('still').evaluate((img) => img.decode())
      assert.equal(await strip.nth(j).getAttribute('aria-current'), 'true')
      assert.equal(await el('title').textContent(), mark.label)
      assert.equal(await el('still').evaluate((img) => img.naturalWidth), item.image.width)
      const cmd = await el('command').innerText()
      assert.equal(cmd, 'npm run player -- --open=./' + name + ' --bookmark=' + mark.id + ' --gate')
      assert.ok(page.url().endsWith('#' + serial(i) + '-' + serial(j)))
      const [x, , z] = mark.eye
      const visible = Math.max(Math.abs(x), Math.abs(z)) <= 16000
      assert.equal(await el('field').isVisible(), visible)
      if (visible) {
        assert.equal(await page.locator('#pins [aria-current=true]').textContent(), serial(j))
        assert.equal(Number(await el('eye').getAttribute('cx')), 500 + x / 32)
        assert.equal(Number(await el('eye').getAttribute('cy')), 500 + z / 32)
      }
      const digest = await el('still').evaluate((img) => img.src.split(',')[1])
      assert.equal(
        createHash('sha256').update(Buffer.from(digest, 'base64')).digest('hex'),
        item.preview.sha256,
      )
      await fit()
      total++
    }
    for (const button of await pins.all()) {
      await button.click({ timeout: 4000 })
      assert.equal(await button.getAttribute('aria-current'), 'true')
      if (await button.evaluate((n) => n.classList.contains('group'))) {
        const before = await button.innerText()
        await button.click()
        assert.notEqual(await button.innerText(), before)
      }
    }
    const [download] = await Promise.all([page.waitForEvent('download'), el('save').click()])
    assert.equal(download.suggestedFilename(), name)
    assert.equal(await readFile(await download.path(), 'utf8'), entry.text)
    await download.saveAs(join(saved, name))
    await download.delete()
    await strip.first().click()
    await el('prev').click()
    assert.equal(await strip.last().getAttribute('aria-current'), 'true')
    await el('next').click()
    await el('zoom').click()
    assert.equal(await el('large').isVisible(), true)
    await page.keyboard.press('ArrowLeft')
    assert.equal(await strip.last().getAttribute('aria-current'), 'true')
    await page.keyboard.press('ArrowRight')
    assert.equal(await strip.first().getAttribute('aria-current'), 'true')
    await page.keyboard.press('Escape')
    await el('reference').click()
    const reference = photos.find((p) => p.serial === world.bookmarks[0].reference)
    if (reference) {
      assert.equal(await el('original').getAttribute('href'), reference.file)
      assert.equal(await el('license').getAttribute('href'), reference.licenseURL)
      assert.equal(await el('author').textContent(), reference.author)
      assert.equal(await el('apply').isDisabled(), true)
    }
    if (i === 0) {
      await shot('locations-compare')
      const ids = await page.evaluate(async () => {
        const select = document.getElementById('category')
        const img = document.getElementById('photo')
        const serials = []
        for (const option of select.options) {
          select.value = option.value
          select.dispatchEvent(new Event('change'))
          const list = document.getElementById('photo-number')
          for (const id of Array.from(list.options, (n) => n.value)) {
            list.value = id
            list.dispatchEvent(new Event('change'))
            await img.decode()
            serials.push([list.selectedOptions[0].textContent.toLowerCase(), img.alt])
          }
        }
        return serials
      })
      assert.deepEqual(
        ids,
        photos.map((p) => [p.serial, p.title]),
      )
      await el('later').click()
      assert.equal(await el('photo-number').inputValue(), '0')
      await page.keyboard.press('ArrowLeft')
      assert.equal(await el('photo-number').inputValue(), String(photos.length - 1))
      assert.equal(await el('category').inputValue(), groups.at(-1).key)
    }
    await page.keyboard.press('Escape')
    const k = Math.max(
      0,
      world.bookmarks.findIndex((m) => m.id === 'vista-1'),
    )
    const expected = JSON.parse(entry.text)
    const ids = Array.from(new Set([k, world.bookmarks.length - 1]))
    for (const index of ids) {
      await strip.nth(index).click()
      await el('reference').click()
      const key = expected.bookmarks[index].reference === 'mist-01' ? 'grass' : 'mist'
      await el('category').selectOption(key)
      expected.bookmarks[index].reference = key + '-01'
      await el('apply').click()
      assert.ok(await el('changes').isVisible())
    }
    const linkedName = 'Everlight-field-' + serial(i) + '-linked.json'
    assert.ok((await el('command').innerText()).includes(linkedName))
    const [edited] = await Promise.all([page.waitForEvent('download'), el('save').click()])
    assert.equal(edited.suggestedFilename(), linkedName)
    const changed = await readFile(await edited.path(), 'utf8')
    assert.deepEqual(JSON.parse(changed), expected)
    parseWorld(changed)
    await edited.saveAs(join(saved, linkedName))
    await edited.delete()
    for (const index of ids) {
      await strip.nth(index).click()
      await el('reference').click()
      await el('reset').click()
    }
    assert.ok(await el('changes').isHidden())
    assert.ok((await el('command').innerText()).includes(name))
    const [reset] = await Promise.all([page.waitForEvent('download'), el('save').click()])
    assert.equal(await readFile(await reset.path(), 'utf8'), entry.text)
    await reset.delete()
  }
  await el('credits').click()
  const notices = await el('authors').innerText()
  assert.ok(notices.includes('Copernicus WorldDEM-30') && notices.includes('Poly Haven'))
  await page.keyboard.press('Escape')
  for (const [width, height] of [
    [1024, 768],
    [390, 812],
  ]) {
    await page.setViewportSize({ width, height })
    for (const [i] of entries.entries()) {
      await nav.nth(i).click()
      await strip.last().click()
      await fit()
    }
    await nav.first().click()
    await shot('locations-' + width)
    await el('reference').click()
    await decode()
    assert.ok(await el('compare').evaluate((n) => n.scrollWidth <= n.clientWidth))
    await page.keyboard.press('Escape')
  }
  assert.deepEqual(errors, [])
  console.log(
    'Offline locations',
    entries.length,
    'worlds',
    total,
    'bookmarks · map pins · downloads ·',
    photos.length,
    'references · link and reset · 3 viewports',
  )
} finally {
  await browser.close()
}
