// Load the exported file without a dev server, make every selection via
// visible controls and validate the exact download bytes with the public API.
import { chromium } from 'playwright'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { parseWorld } from 'astra-engine/core'

const out = process.env.OUT ?? 'artifacts/trailbook'
const read = (name) => readFile(join(out, name), 'utf8')
const path = pathToFileURL(join(out, 'astra-trailbook.ko.html')).href
const plan = JSON.parse(await read('plan.json'))
const report = JSON.parse(await read('results.json'))
const sum = (bytes) => createHash('sha256').update(bytes).digest('hex')
const proofs = { html: sum(await read('astra-trailbook.ko.html')), trials: [], widths: [], requests: [] }
const browser = await chromium.launch({
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  executablePath: process.env.CHROMIUM_PATH,
})
const errors = []
try {
  const page = await browser.newPage({
    offline: true,
    acceptDownloads: true,
    viewport: { width: 1440, height: 945 },
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 256))
  })
  page.on('request', (r) => {
    if (!r.url().startsWith('data:') && !r.url().startsWith('blob:'))
      proofs.requests.push(r.url().slice(0, 200))
  })
  await page.goto(path)
  assert.deepEqual(errors, [])
  const click = (id) => page.locator('#' + id).click()
  const decode = async (id) =>
    page.locator('#' + id).evaluate(async (img) => {
      await img.decode()
      return [img.naturalWidth, img.naturalHeight]
    })
  const screen = (name) => page.screenshot({ path: join(out, name + '.png'), fullPage: true })
  const archive = join(out, 'worlds')
  await mkdir(archive, { recursive: true })
  let lastSave = -Infinity
  for (const [r, region] of plan.regions.entries()) {
    await click(r ? 'basin' : 'island')
    await click('places')
    const w = parseWorld(await readFile('worlds/' + region.id + '.json', 'utf8'))
    const verify = async (view, scale) => {
      const { mark, kind } = view
      const log = report.captures.find(
        (c) => c.mark === mark.id && c.id === region.id && c.scale === scale,
      )
      assert.ok(log)
      assert.equal(await page.locator('#place').innerText(), mark.label)
      assert.deepEqual(await decode('land'), [log.width, log.height])
      const sha = await page.locator('#land').evaluate(async (image) => {
        const data = Uint8Array.from(atob(image.src.split(',')[1]), (c) => c.charCodeAt(0))
        const hash = await crypto.subtle.digest('SHA-256', data)
        return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
      })
      assert.equal(sha, log.sha256)
      // Recent Chromium builds dropped the 21st rapid save in this offline
      // document. Pace real clicks while still checking every downloaded file.
      const remaining = 600 - (performance.now() - lastSave)
      if (remaining > 0) await pause(remaining)
      lastSave = performance.now()
      const incoming = page.waitForEvent('download')
      await click('save')
      const download = await incoming
      const name = download.suggestedFilename()
      assert.equal(name, region.id + '-' + mark.id + '-' + scale * 100 + '.json')
      const screenshot = join(archive, name)
      await download.saveAs(screenshot)
      const doc = await readFile(screenshot, 'utf8')
      const expected = structuredClone(w)
      expected.render.resolution = scale
      if (kind !== 'bookmark') expected.bookmarks.push(mark)
      assert.deepEqual(parseWorld(doc), expected)
      assert.ok(
        (await page.locator('#command').textContent()).includes('--bookmark=' + mark.id + ' --gate'),
      )
      proofs.trials.push({ name, mark: mark.id, frame: mark.frame, kind, image: sha, world: sum(doc) })
      assert.deepEqual(errors, [])
    }
    const sites = region.views.filter((v) => v.kind === 'bookmark')
    for (const [i, v] of sites.entries()) {
      await page.locator('#strip button').nth(i).click()
      const photo = await decode('photo')
      assert.ok(photo[0] > 0 && photo[1] > 0)
      assert.equal(await page.locator('#serial').innerText(), v.mark.reference)
      const note = await page.locator('#note').innerText()
      assert.ok(note.length > 35 && !note.includes('undefined'), note)
      if (!i) await screen(region.id + '-places')
      await verify(v, 0.75)
    }
    await click('walk')
    assert.deepEqual(await decode('map'), [512, 512])
    if ((await page.locator('#reverse').getAttribute('aria-pressed')) === 'true') await click('reverse')
    for (const side of ['walk', 'back']) {
      if (side === 'back') await click('reverse')
      const stations = region.views.filter((v) => v.kind === side)
      assert.equal(stations.length, plan.stops)
      for (const [i, v] of stations.entries()) {
        await page.locator('#station').fill(String(i))
        if (i === 8) await screen(region.id + '-' + side)
        await verify(v, 0.5)
      }
    }
    await page.locator('#plot').click({ position: { x: 96, y: 99 } })
    assert.equal(await page.locator('#land').isVisible(), true)
    await click('compare')
    await page.locator('#wipe').fill('36')
    for (const [i, v] of sites.filter((v) => v.scales.length > 1).entries()) {
      await page.locator('#strip button').nth(i).click()
      for (const [button, scale] of [
        ['draft', 0.5],
        ['balanced', 0.75],
        ['full', 1],
      ]) {
        await click(button)
        assert.equal(await page.locator('#split').isVisible(), scale < 1)
        if (scale < 1) assert.deepEqual(await decode('native'), [1920, 800])
        if (!i && scale === 0.5) await screen(region.id + '-compare')
        // The 75% stored view was already exported under its bookmark.
        if (scale !== 0.75) await verify(v, scale)
      }
    }
    await click('balanced')
    await click('zoom')
    await decode('mini')
    await page.locator('#overview').click({ position: { x: 21, y: 38 } })
    const checkZoom = async (power) => {
      const rect = await page.evaluate(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect().toJSON()
        return { frame: box('frame'), left: box('land'), right: box('native'), divider: box('divider') }
      })
      const { frame, left, right, divider } = rect
      for (const axis of ['width', 'height', 'x', 'y'])
        assert.ok(Math.abs(left[axis] - right[axis]) < 0.2, JSON.stringify(rect))
      assert.ok(Math.abs(left.width / frame.width - power) < 0.001)
      assert.ok(Math.abs(frame.width / frame.height - 2.4) < 0.01)
      assert.ok(Math.abs((divider.left + divider.width / 2 - frame.left) / frame.width - 0.36) < 0.002)
      return left.x
    }
    const x = await checkZoom(3)
    await page.locator('#overview').press('ArrowRight')
    assert.ok((await checkZoom(3)) < x)
    await screen(region.id + '-zoom')
    await click('expand')
    await checkZoom(3)
    await page.keyboard.press('z')
    await checkZoom(1)
    assert.equal(await page.locator('#overview').isVisible(), false)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Escape')
    assert.ok(await page.getByRole('button', { name: '풍경만 보기', exact: true }).isVisible())
    await click('help')
    await page.getByRole('dialog').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    console.log(region.id, 'verified', proofs.trials.length, 'views')
  }
  for (const width of [1920, 1280, 940, 744, 412, 360]) {
    await page.setViewportSize({ width, height: 900 })
    for (const mode of ['places', 'walk', 'compare']) {
      await click(mode)
      const layout = await page.evaluate(() => {
        const bounds = document.querySelector('#land').getBoundingClientRect()
        return {
          width: innerWidth,
          overflow: document.documentElement.scrollWidth - innerWidth,
          aspect: bounds.width / bounds.height,
        }
      })
      assert.ok(layout.overflow <= 1 && Math.abs(layout.aspect - 2.4) < 0.01, JSON.stringify(layout))
      proofs.widths.push({ mode, ...layout })
      if (width === 412) await screen('narrow-' + mode)
    }
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(proofs.requests, [path])
  proofs.requests = ['file:astra-trailbook.ko.html']
  assert.equal(new Set(proofs.trials.map((v) => v.name)).size, report.captures.length)
  await writeFile(join(out, 'page.json'), JSON.stringify(proofs, null, 2) + '\n')
  console.log(proofs.trials.length, 'worlds,', proofs.widths.length, 'layouts, no outbound traffic')
} finally {
  await browser.close()
}
