import { chromium } from 'playwright'
import { resolve, sep } from 'node:path'
import { access, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
const root = resolve(process.env.OUT ?? 'artifacts/Everlight-Terrain')
const records = (await readFile(resolve(root, 'SHA256SUMS.txt'), 'utf8')).trim().split('\n')
const highlands = records.some((row) => row.endsWith('  pages/everlight-sections.ko.html'))
const video = records.some((row) => row.endsWith('  pages/everlight-crossing.ko.html'))
const finder = records.some((row) => row.endsWith('  pages/everlight-finder.ko.html'))
const ridge = records.some((row) => row.endsWith('  pages/everlight-ridge.ko.html'))
assert.equal(records.length, (highlands ? 61 : 45) + Number(finder) + Number(ridge))
assert.equal(records.filter((row) => row.endsWith('.json')).length, highlands ? 20 : 15)
assert.equal(new Set(records.map((line) => line.split('  ')[1])).size, records.length)
for (const record of records) {
  const [hash, name] = record.split('  ')
  const file = resolve(root, name)
  assert.ok(file.startsWith(root + sep))
  const bytes = await readFile(file)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hash)
}
// Intercept every request. The loopback name is only a document origin,
// no server is started and even off-origin fonts and scripts fail the test.
const host = 'http://127.0.0.1:5815'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  args: ['--disable-gpu'],
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('favicon.ico')) errors.push(m.text().slice(0, 160))
  })
  page.setDefaultTimeout(18000)
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== host) {
      errors.push(url.origin)
      return route.abort()
    }
    const p = resolve(root, decodeURIComponent(url.pathname.slice(1)))
    if (!p.startsWith(root + sep)) return route.abort()
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 })
    return route.fulfill({ path: p })
  })
  await page.goto(host + '/index.html')
  assert.equal(await page.locator('#horizon').count(), Number(highlands))
  const check = async () => {
    await page.locator('#hero').evaluate((img) => img.decode())
    const width = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
    assert.ok(width[0] <= width[1], JSON.stringify(width))
  }
  for (const [i, id] of ['03-krossa', '04-stokksnes', '05-landmannalaugar'].entries()) {
    await page.locator('.choice button').nth(i).click()
    await check()
    assert.ok((await page.locator('#hero').getAttribute('src')).includes(id))
    assert.ok((await page.locator('#world').getAttribute('href')).includes(id))
    assert.equal(
      await page.locator('#pano').getAttribute('href'),
      'pages/everlight-panorama.ko.html#0' + [1, 3, 4][i],
    )
    assert.equal(await page.locator('#detail').getAttribute('href'), 'worlds/' + id + '-detail.json')
    assert.ok(page.url().endsWith('#' + id))
    const links = await page.locator('a').evaluateAll((elements) => elements.map((a) => a.href))
    for (const link of links) {
      const url = new URL(link)
      assert.equal(url.origin, host)
      const target = resolve(root, url.pathname.slice(1))
      assert.ok(target.startsWith(root + sep))
      await access(target)
    }
    if (i === 0) await page.screenshot({ path: 'artifacts/fieldkit.png' })
    // Offscreen lazy images do not start fetching until scrolled into view.
    const poster = page.locator('#clip img')
    await poster.scrollIntoViewIfNeeded()
    await poster.evaluate((img) => img.decode())
    assert.equal(await poster.getAttribute('src'), 'media/motion-0' + [1, 3, 4][i] + '.png')
    if (highlands) {
      const range = page.locator('#horizon')
      await range.scrollIntoViewIfNeeded()
      await range.locator('input').fill('38')
      assert.equal(await range.locator('.split').evaluate((n) => n.style.getPropertyValue('--x')), '38%')
      const sources = await range.locator('img').evaluateAll((imgs) =>
        Promise.all(
          imgs.map(async (img) => {
            await img.decode()
            return [img.getAttribute('src'), img.naturalWidth, img.naturalHeight]
          }),
        ),
      )
      assert.deepEqual(
        sources,
        ['surround', 'centre'].map((key) => ['media/' + id + '-' + key + '.png', 1152, 480]),
      )
      const target = await page.locator('#outerWorld').getAttribute('href')
      const world = JSON.parse(await readFile(resolve(root, target), 'utf8'))
      assert.equal(world.terrain.elevation.id, id.slice(3))
      assert.equal(world.terrain.elevation.surround, true)
      const mark = world.bookmarks.find((b) => b.id === 'outer')
      assert.equal(
        await page.locator('#outerPhoto').getAttribute('href'),
        'pages/everlight-terrain-atlas.ko.html#' + mark.reference,
      )
      assert.equal(
        await page.locator('#outerSection').getAttribute('href'),
        'pages/everlight-sections.ko.html#' + id + '-detail',
      )
      if (i === 1) await range.screenshot({ path: 'artifacts/fieldkit-horizon.png' })
    }
    console.log('Location and motion still verified', id)
  }
  for (const [id, x] of [
    ['swatch', '79'],
    ['direction', '37'],
  ]) {
    const split = page.locator('#' + id + ' .split')
    await split.scrollIntoViewIfNeeded()
    await split.locator('input').fill(x)
    assert.equal(await split.evaluate((n) => n.style.getPropertyValue('--x')), x + '%')
    await split.locator('img').evaluateAll((imgs) => Promise.all(imgs.map((img) => img.decode())))
  }
  assert.equal(
    await page.locator('#swatch .split').evaluate((n) => n.style.getPropertyValue('--x')),
    '79%',
  )
  for (const id of ['rainline', 'cottongrass']) {
    const row = page.locator('#' + id)
    await row.scrollIntoViewIfNeeded()
    const path = await row.locator('.download').getAttribute('href')
    assert.equal(path, 'worlds/' + id + '.json')
    const world = JSON.parse(await readFile(resolve(root, path), 'utf8'))
    assert.equal(await row.locator('.pigment').textContent(), world.terrain.high)
    assert.equal(
      await row.locator('.original').getAttribute('href'),
      'pages/everlight-terrain-atlas.ko.html#' + world.bookmarks[0].reference,
    )
    const dimensions = await row.locator('a.view img').evaluateAll(async (list) =>
      Promise.all(
        list.map(async (img) => {
          await img.decode()
          return [img.naturalWidth, img.naturalHeight]
        }),
      ),
    )
    assert.equal(dimensions[0][0], 960)
    assert.deepEqual(dimensions[1], [2592, 1080])
    const center = await row.evaluate((article) => {
      const pin = article.querySelector('.pin').getBoundingClientRect()
      const img = article.querySelector('img')
      const box = img.getBoundingClientRect()
      return [
        Math.floor(((pin.x + 0.5 * pin.width - box.x) / box.width) * img.naturalWidth),
        Math.floor(((pin.y + 0.5 * pin.height - box.y) / box.height) * img.naturalHeight),
      ]
    })
    assert.deepEqual(center, id === 'rainline' ? [203, 466] : [399, 258])
    await row.locator('summary').click()
    const audit = row.locator('.audit')
    await audit.scrollIntoViewIfNeeded()
    const images = await audit.locator('img').evaluateAll((imgs) =>
      Promise.all(
        imgs.map(async (img) => {
          await img.decode()
          return [img.getAttribute('src'), img.naturalWidth, img.naturalHeight]
        }),
      ),
    )
    assert.deepEqual(
      images,
      ['after', 'before', 'changes'].map((type) => ['media/' + id + '-' + type + '.png', 1152, 480]),
    )
    await audit.locator('input').fill('65')
    await audit.locator('input').press('ArrowLeft')
    assert.equal(await audit.locator('.split').evaluate((n) => n.style.getPropertyValue('--x')), '64%')
    const base = await audit.locator('.before').getAttribute('href')
    const draft = JSON.parse(await readFile(resolve(root, base), 'utf8'))
    assert.equal(draft.terrain.high, '#8a884a')
    draft.terrain.high = world.terrain.high
    assert.deepEqual(draft, world)
    const [a, b, mapped] = await Promise.all(
      images.map(async ([file]) => PNG.sync.read(await readFile(resolve(root, file))).data),
    )
    let changed = 0
    for (let i = 0; i < mapped.length; i += 4) {
      const d = Math.max(
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]),
      )
      const v = Math.round((255 * Math.log1p(d)) / Math.log(256))
      if (d >= 4) changed++
      if (mapped[i] !== v || mapped[i + 1] !== v || mapped[i + 2] !== v || mapped[i + 3] !== 255)
        assert.fail('차이 표시 오류 ' + id + ' · ' + i / 4)
    }
    const ratio = ((changed * 400) / mapped.length).toFixed(2) + '%'
    assert.ok((await audit.locator('.summary').textContent()).includes(ratio))
    assert.deepEqual(await audit.locator('.scale span').allTextContents(), [
      '0',
      '1',
      '3',
      '7',
      '15',
      '31',
      '63',
      '127',
      '255',
    ])
    await row.screenshot({ path: 'artifacts/fieldkit-' + id + '.png' })
    await row.locator('summary').click()
  }
  await page.locator('#field').screenshot({ path: 'artifacts/fieldkit-pairs.png' })
  await page.locator('#rainline summary').click()
  for (const width of [1440, 1280, 1024, 840, 440, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    await check()
    if ([390, 1024].includes(width))
      await page.screenshot({ path: 'artifacts/fieldkit-' + width + '.png', fullPage: true })
  }

  await page.locator('#rainline summary').click()
  await page.setViewportSize({ width: 1440, height: 850 })
  for (const [id, photo] of [
    ['rainline', 'LAVA-01'],
    ['cottongrass', 'GRASS-01'],
    ['direction', 'MIST-08'],
  ]) {
    await page.locator('#' + id + (id === 'direction' ? ' p a' : ' .original')).click({ timeout: 60000 })
    await page.locator('#lightbox[open]').waitFor()
    assert.ok((await page.locator('#view b').textContent()).startsWith(photo))
    await page.goBack({ timeout: 60000 })
  }
  for (const [i, location] of ['Krossá', 'Stokksnes', 'Landmannalaugar'].entries()) {
    for (const [link, ready] of [
      ['photo', '#lightbox[open]'],
      ['lesson', '#key:not(:empty)'],
      ['site', '#label:not(:empty)'],
      ['pano', '#surface[aria-busy=false]'],
      ['motion-study', '#time:enabled[max="383"]'],
    ]) {
      await page.goto(host + '/index.html')
      await page.locator('.choice button').nth(i).click()
      const url = page.url()
      await page.locator('#' + link).click({ timeout: 60000 })
      await page.locator(ready).waitFor({ timeout: 90000, state: 'attached' })
      if (link === 'photo')
        assert.ok(
          (await page.locator('#view b').textContent()).startsWith(
            ['LAVA-01', 'SHORE-07', 'FOLD-08'][i],
          ),
        )
      if (link === 'lesson')
        assert.equal(
          await page.locator('#key').textContent(),
          ['terrain.cover', 'water.shoreDepth', 'terrain.strata.strength'][i],
        )
      if (link === 'site') {
        assert.ok(page.url().endsWith(['#1-1', '#2-1', '#3-2'][i]))
        assert.ok((await page.locator('#label').textContent()).includes(location))
      }
      if (link === 'pano') {
        const place = await page.locator('#place').textContent()
        assert.ok(place.startsWith(['01', '03', '04'][i]) && place.includes(location))
      }
      if (link === 'motion-study') {
        await page.waitForFunction(
          (k) => Number(document.getElementById('time').value) === k,
          [0, 192, 288][i],
        )
        assert.ok((await page.locator('#name').textContent()).includes(location))
      }
      console.log('local link verified', link, page.url().split('/').at(-1))
      await page.goBack({ timeout: 60000 })
      assert.equal(page.url(), url)
      await page.locator('#name:not(:empty)').waitFor()
      assert.ok((await page.locator('#name').textContent()).startsWith(location))
    }
  }
  if (ridge) {
    await page.goto(host + '/index.html#03-krossa')
    const b = page.locator('#ridge')
    assert.equal(await b.getAttribute('href'), 'pages/everlight-ridge.ko.html')
    assert.match(await b.textContent(), /113개 지점/)
    await b.click({ timeout: 60000 })
    await page
      .locator('#choices button[aria-pressed=true]')
      .waitFor({ state: 'attached', timeout: 90000 })
    assert.equal(await page.locator('#photoId').textContent(), 'SHORE-02')
    assert.match(await page.locator('#rms').textContent(), /5\.32 px/)
  }
  if (finder) {
    await page.goto(host + '/index.html#03-krossa')
    const button = page.locator('#finder')
    const total = (await button.textContent()).match(/(\d+)개 시점/)[1]
    assert.equal(await button.getAttribute('href'), 'pages/everlight-finder.ko.html')
    await button.click({ timeout: 60000 })
    await page.locator('#hits button[aria-pressed=true]').waitFor({ state: 'attached', timeout: 90000 })
    assert.equal(await page.locator('#found').textContent(), '1–5 / ' + total)
    assert.equal(await page.locator('#photoId').textContent(), 'LAVA-01')
  }
  if (highlands) {
    await page.goto(host + '/index.html#03-krossa')
    const jump = async (element, selector, expect) => {
      await element.click({ timeout: 60000 })
      await page.locator(selector).waitFor({ state: 'attached', timeout: 90000 })
      assert.ok((await page.locator(selector).textContent()).includes(expect), selector + ' · ' + expect)
      await page.goBack({ timeout: 60000 })
      assert.equal(page.url(), host + '/index.html#03-krossa')
    }
    await jump(page.locator('#outerPhoto'), '#view b', 'MASS-12')
    await jump(page.locator('#section'), '#name:not(:empty)', '설산 너머의 골짜기')
    const route = page.locator('#route')
    await route.scrollIntoViewIfNeeded()
    await route.locator('.path img').evaluateAll((imgs) => Promise.all(imgs.map((img) => img.decode())))
    await route.screenshot({ path: 'artifacts/fieldkit-route.png' })
    for (const [i, frame] of [0, 1440, 2880].entries()) {
      const link = route.locator('.path a').nth(i)
      assert.equal(
        await link.getAttribute('href'),
        'pages/everlight-crossing' + (video ? '' : '-pairs') + '.ko.html#frame=' + frame,
      )
      await jump(link, '#frame:not(:empty)', '#' + frame)
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    'Verified',
    (highlands ? 23 : 18) + Number(finder) + Number(ridge),
    'local links, 2 samples,',
    highlands ? 5 : 4,
    'splits, 2 difference maps, 7 widths,',
    records.length,
    'hashes',
  )
} finally {
  await browser.close()
}
