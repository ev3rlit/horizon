import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hash, width, height } from '../scripts/sections/views.mjs'
import { inspectGeometry } from './section-geometry.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const dir = process.env.OUT ?? 'artifacts/sections'
const open = (path) => readFile(join(dir, path))
const html = (await open('everlight-sections.ko.html')).toString('utf8')
const meta = JSON.parse(await open('results.json'))
const run = JSON.parse(await open('desktop.json'))
assert.equal(meta.html, hash(html))
assert.equal(meta.archive, run.archive)
const data = JSON.parse(
  html.split('<script type="application/json" id="data">')[1].split('</script>')[0],
)
const { rows } = data
assert.equal(rows.length, 24)
assert.equal(new Set(rows.map((r) => r.info.id)).size, 24)
for (const [i, { info, source, preview, pitch, clearance, level, intervals, sight }] of rows.entries()) {
  const proof = meta.shots[i]
  assert.equal(info.id, proof.id)
  assert.equal(hash(source), proof.world)
  assert.equal(hash(Buffer.from(preview, 'base64')), proof.preview)
  assert.equal(hash(JSON.stringify({ pitch, clearance, level, intervals, sight })), proof.geometry)
  assert.equal(hash(await open(info.id + '.png')), proof.png)
  assert.equal(proof.png, run.shots[i].png)
  assert.equal(proof.world, run.shots[i].sha256)
  assert.equal(proof.world, hash(await open('worlds/' + info.file)))
}
const geometry = await inspectGeometry(rows)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
const report = { html: meta.html, browser: browser.version(), geometry, display: [], widths: [] }
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 256))
  })
  await page.route('**/*', (r) => {
    errors.push('unexpected request ' + r.request().url().slice(0, 80))
    return r.abort()
  })
  await page.setContent(html)
  page.setDefaultTimeout(15000)
  const at = (name) => page.locator('#' + name)
  const shot = (id) => page.locator('[data-key="' + id + '"]')
  const scale = (i) => page.locator('#scales button').nth(i)
  const capture = (file) => page.screenshot({ path: join(dir, file + '.png') })
  const scene = () =>
    at('scene').evaluate(async (img) => {
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      canvas.getContext('2d').drawImage(img, 0, 0)
      return canvas.toDataURL('image/png').split(',')[1]
    })
  await at('scene').evaluate((img) => img.decode())
  await capture('sections')
  assert.equal(await page.locator('.shot').count(), 24)
  for (const [index, row] of rows.entries()) {
    const { info, intervals } = row
    await shot(info.id).click()
    assert.equal(await at('name').textContent(), info.label)
    assert.equal(await page.evaluate(() => location.hash.slice(1)), info.id)
    assert.equal(await shot(info.id).getAttribute('aria-current'), 'true')
    const jpeg = measureRGB(await open(info.id + '.png'), Buffer.from(await scene(), 'base64'))
    assert.deepEqual([jpeg.width, jpeg.height], [width, height])
    assert.ok(jpeg.mean < 6 && jpeg.sigma > 12, JSON.stringify({ id: info.id, jpeg }))
    const args = ' -- --open=./' + info.file + ' ' + info.flag + ' --gate'
    assert.equal(await at('player').textContent(), 'npm run player' + args)
    assert.equal(await at('studio').textContent(), 'npm start' + args)
    const [download] = await Promise.all([page.waitForEvent('download'), at('save').click()])
    assert.equal(download.suggestedFilename(), info.file)
    assert.equal(hash(await readFile(await download.path())), info.sha256)
    let transitions = 0
    for (const [i, { samples }] of intervals.entries()) {
      await scale(i).click()
      const conditions = [
        ['open', (s) => s[1] !== null && s[2] === null],
        ['blocked', (s) => s[2] !== null],
        ['outside', (s) => s[1] === null && s[2] === null],
      ]
      for (const [kind, test] of conditions) {
        const k = samples.findIndex(test)
        if (k === -1) continue
        await at('point').fill(String(k))
        assert.equal(await at('state').getAttribute('data-kind'), kind, info.id + ' ' + kind)
        assert.equal(await at('pin').isVisible(), kind === 'open')
        if (kind === 'open') {
          const image = await at('scene').boundingBox(),
            circle = await at('pin').boundingBox()
          assert.ok(Math.abs(image.x + image.width / 2 - circle.x - circle.width / 2) < 0.05)
          assert.ok(
            Math.abs(image.y + (image.height * samples[k][1]) / height - circle.y - circle.height / 2) <
              0.05,
          )
        }
        transitions++
      }
    }
    const distances = row.sight.map((s) => s?.[0] ?? -1)
    const furthest = Math.max(...distances)
    const indexOfFar = distances.indexOf(furthest)
    await at('far').click()
    assert.equal(await at('scan').getAttribute('aria-valuenow'), String(indexOfFar))
    assert.equal(await at('state').getAttribute('data-kind'), 'open')
    const measured = parseFloat((await at('distance').textContent()).replaceAll(',', ''))
    assert.ok(Math.abs(measured - furthest) <= 0.5)
    const band = intervals.findIndex((p) => p.range >= furthest)
    assert.equal(await scale(band).getAttribute('aria-pressed'), 'true')
    if (info.id === '03-krossa-detail') await capture('distant')
    await at('scan').press('Home')
    const sky = await at('state').getAttribute('data-kind')
    assert.equal(sky, row.sight[0] ? 'open' : 'sky')
    await at('scan').press('ArrowDown')
    assert.equal(await at('scan').getAttribute('aria-valuenow'), '1')
    await at('scan').press('End')
    assert.equal(await at('scan').getAttribute('aria-valuenow'), String(height - 1))
    report.display.push({ id: info.id, sha256: info.sha256, jpeg, transitions, furthest, indexOfFar })
    console.log(index + 1, info.id, jpeg.mean.toFixed(3), transitions)
  }
  await shot('04-stokksnes-detail').click()
  await scale(2).click()
  await at('point').fill('340')
  assert.equal(await at('state').getAttribute('data-kind'), 'blocked')
  await at('scene').evaluate((img) => img.decode())
  await capture('blocked')
  await at('point').press('ArrowRight')
  assert.equal(await at('point').inputValue(), '341')
  await at('point').press('ArrowLeft')
  assert.equal(await at('point').inputValue(), '340')
  const hit = await at('point').boundingBox()
  await page.mouse.click(hit.x + hit.width * 0.5, hit.y + hit.height * 0.55)
  assert.ok(Math.abs(200 - Number(await at('point').inputValue())) <= 1)
  await at('toggle').click()
  assert.equal(await at('guide').isVisible(), false)
  assert.equal(await at('scan').isVisible(), false)
  await at('toggle').click()
  assert.equal(await at('guide').isVisible(), true)
  assert.equal(await at('scan').isVisible(), true)
  assert.deepEqual(await at('scan').boundingBox(), await at('scene').boundingBox())
  await at('sort').click()
  const keys = () => page.locator('.shot').evaluateAll((buttons) => buttons.map((b) => b.dataset.key))
  const byHeight = rows.toSorted((a, b) => a.clearance - b.clearance)
  assert.deepEqual(
    await keys(),
    byHeight.map((r) => r.info.id),
  )
  for (const place of ['krossa', 'stokksnes', 'landmannalaugar']) {
    await at('filter').selectOption(place)
    const expected = byHeight.filter((row) => row.info.place === place).map((row) => row.info.id)
    assert.deepEqual(await keys(), expected)
    assert.ok(expected.includes(await page.evaluate(() => location.hash.slice(1))))
  }
  await at('filter').selectOption('all')
  await at('sort').click()
  await shot('cottongrass').click()
  await scale(1).click()
  await at('scene').evaluate((img) => img.decode())
  const screen = await at('scan').boundingBox()
  const x = screen.x + screen.width * 0.24
  await page.mouse.move(x, screen.y + 10)
  await page.mouse.down()
  await page.mouse.move(x, screen.y + screen.height * (300.5 / height), { steps: 6 })
  await page.mouse.up()
  const scan = Number(await at('scan').getAttribute('aria-valuenow'))
  assert.ok(Math.abs(scan - 300) <= 1)
  const water = rows.find((r) => r.info.id === 'cottongrass').sight[scan]
  assert.ok(water[1] < 0)
  assert.equal(await at('surface').textContent(), '수면 Y')
  assert.equal(await scale(0).getAttribute('aria-pressed'), 'true')
  assert.ok(Math.abs(parseFloat(await at('distance').textContent()) - water[0]) < 0.006)
  await capture('wetland')
  await at('how').click()
  assert.ok(await at('launch').isVisible())
  await capture('command')
  await at('close').click()
  assert.ok(await at('launch').isHidden())
  for (const w of [1600, 1440, 1280, 1000, 820, 480, 390, 320]) {
    await page.setViewportSize({ width: w, height: 900 })
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const result = await page.evaluate(() => {
      const overflow = ['html', 'body', 'article', '#plot', 'section', '#list'].filter((q) => {
        const el = document.querySelector(q)
        return el.scrollWidth > el.clientWidth + 1
      })
      const boxes = Array.from(document.querySelectorAll('#profile text')).map((n) =>
        n.getBoundingClientRect(),
      )
      const collided = boxes.some((a, i) =>
        boxes
          .slice(i + 1)
          .some((b) => a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y),
      )
      return { overflow, collided }
    })
    assert.deepEqual(result, { overflow: [], collided: false }, 'viewport ' + w)
    report.widths.push(w)
    if (w === 390) await capture('narrow')
  }
  assert.deepEqual(errors, [])
  await writeFile(join(dir, 'checks.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(
    report.widths.length,
    'widths, 24 JSON downloads, all projections and section checks passed',
  )
} finally {
  await browser.close()
}
