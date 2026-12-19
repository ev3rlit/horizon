import { chromium } from 'playwright'
import { join, resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { parseWorld } from 'everlight-engine/core'
import { sha, number } from '../scripts/sequence/store.mjs'

const base = resolve(process.env.OUT ?? 'artifacts/Everlight-Ground')
const read = (p) => readFile(join(base, p))
const json = async (p) => JSON.parse((await read(p)).toString('utf8'))
const manifest = (await read('SHA256SUMS.txt')).toString('utf8').trim().split('\n')
const verified = new Map()
for (const line of manifest) {
  const [hash, name] = line.split('  ')
  assert.ok(/^[a-z0-9A-Z_./-]+$/.test(name) && !name.includes('..') && !name.startsWith('/'))
  assert.ok(!verified.has(name))
  assert.equal(sha(await read(name)), hash)
  verified.set(name, hash)
}
assert.equal(verified.size, 53)
assert.equal([...verified.keys()].filter((n) => n.startsWith('photos/')).length, 17)
const credits = (await read('CREDITS.txt')).toString('utf8')
const photos = JSON.parse(await readFile('docs/references/terrain.json', 'utf8')).photos
const rails = (await json('checks/rails.json')).results
const app = await json('checks/player.json')
assert.equal(rails.length, 6)
const host = 'http://127.0.0.1:5815/'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  args: ['--disable-gpu'],
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1520, height: 1000 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 220))
  })
  // The intercepted origin serves only files from this manifest.
  await page.route('**/*', (route) => {
    const u = route.request().url()
    const key = u.slice(host.length)
    if (u === host + 'favicon.ico') return route.fulfill({ status: 204 })
    if (!u.startsWith(host) || !verified.has(key)) {
      errors.push(u)
      return route.abort()
    }
    return route.fulfill({ path: join(base, key) })
  })
  await page.goto(host + 'index.html')
  assert.equal(await page.locator('script').count(), 0)
  assert.equal(await page.locator('section').count(), rails.length)
  const localLinks = await page
    .locator('a')
    .evaluateAll((a) =>
      a
        .filter((el) => !/^(https:|data:)/.test(el.getAttribute('href')))
        .map((el) => el.getAttribute('href')),
    )
  for (const link of localLinks) {
    if (link.startsWith('#')) assert.equal(await page.locator('[id="' + link.slice(1) + '"]').count(), 1)
    else assert.ok(verified.has(link) || link === 'SHA256SUMS.txt', link)
  }
  for (const [i, r] of rails.entries()) {
    const nav = page.locator('nav a').nth(i)
    await nav.click()
    assert.equal(page.url(), host + 'index.html#' + r.name)
    const card = page.locator('section[id="' + r.name + '"]')
    assert.equal(await card.locator('article').count(), 3)
    const world = 'worlds/' + r.name + '.json'
    assert.equal(verified.get(world), r.world)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      card.locator('.action').click(),
    ])
    assert.equal(download.suggestedFilename(), r.name + '.json')
    assert.equal(sha(await readFile(await download.path())), r.world)
    const doc = parseWorld((await read(world)).toString('utf8'))
    for (const [j, m] of doc.bookmarks.entries()) {
      const cell = card.locator('article').nth(j)
      const p = photos.find((p) => p.serial === m.reference)
      for (const info of [p.file, p.author, p.licenseURL, p.sha256, p.title])
        assert.ok(credits.includes(info))
      const check = app.views[i].checks[j]
      assert.equal(check.frame, m.frame)
      const source = await cell.locator('img').evaluateAll(async (imgs) =>
        Promise.all(
          imgs.map(async (img) => {
            img.loading = 'eager'
            await img.decode()
            return [img.getAttribute('src'), img.naturalWidth]
          }),
        ),
      )
      const png = 'frames/' + r.name + '-' + number(m.frame) + '.png'
      const photo = 'photos/' + m.reference + '.jpg'
      assert.deepEqual(source, [
        [png, 1152],
        [photo, 960],
      ])
      assert.equal(verified.get(png), check.source)
      assert.equal(verified.get(photo), p.sha256)
      assert.deepEqual(
        await cell.locator('a').evaluateAll((links) => links.map((el) => el.getAttribute('href'))),
        [png, photo, p.file, p.licenseURL],
      )
    }
    const curve = await card.locator('.trace').evaluate((t) => Array.from(t.points, (p) => [p.x, p.y]))
    assert.equal(curve.length, 3265)
    assert.ok(curve.every(([x, y], k) => Math.abs(x - (960 * k) / 3264) < 0.0001 && y >= 0 && y <= 80))
    const levels = curve.map((p) => 1.9 - p[1] / 200)
    assert.ok(Math.abs(Math.min(...levels) - r.independent.low) < 0.000001)
    assert.ok(Math.abs(Math.max(...levels) - r.independent.high) < 0.000001)
    if (i === 0 || i === 2 || i === 4)
      await card.screenshot({ path: 'artifacts/rail-album-' + i + '.png' })
  }
  const widths = [1920, 1520, 1280, 1181, 1080, 920, 821, 768, 701, 645, 410, 375, 320]
  for (const width of widths) {
    await page.setViewportSize({ width, height: 1040 })
    const overflow = await page.evaluate(() => {
      const bad = []
      for (const el of document.querySelectorAll(
        'body,header,main,section,.scale,a,small,p,figcaption,.meta,.value,.motif,.picture,.chart',
      )) {
        const r = el.getBoundingClientRect()
        if (
          r.width &&
          (r.left < -0.5 ||
            r.right > innerWidth + 0.5 ||
            (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1))
        )
          bad.push(
            (el.className || el.tagName) +
              ' ' +
              r.left +
              '..' +
              r.right +
              ' ' +
              el.scrollWidth +
              '/' +
              el.clientWidth,
          )
      }
      return bad
    })
    assert.deepEqual(overflow, [], 'Overflow at ' + width + ': ' + overflow.slice(0, 4).join(', '))
    await page.evaluate(() => window.scrollTo(0, 0))
    if ([1520, 375].includes(width))
      await page.screenshot({ path: 'artifacts/rail-album-' + width + '.png' })
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS',
    verified.size,
    'hashes,',
    rails.length,
    'worlds,',
    localLinks.length,
    'local links,',
    widths.length,
    'widths, 18 original renders, 17 attributed photographs',
  )
} finally {
  await browser.close()
}
