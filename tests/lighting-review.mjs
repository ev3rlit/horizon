import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { sha } from '../scripts/sequence/store.mjs'
import { root, collections, base, highlands, modes } from '../scripts/lighting-review/plan.mjs'

const first = highlands ? '06-outcrop' : '09-scarp'
const last = highlands ? '02-rimrock' : '08-clay'
const errors = []
const data = JSON.parse(await readFile(join(root, 'measurements.json'), 'utf8'))
assert.equal(data.base, base)
if (data.movie) {
  assert.equal(data.movie.frames, highlands ? 1032 : 648)
  if (highlands) {
    assert.equal(Object.keys(data.movie.takes).length, 12)
    let at = 0
    for (const [id, take] of Object.entries(data.movie.takes)) {
      assert.equal(take.start, at)
      assert.equal(take.file, 'shots/' + id + '.json')
      assert.equal(sha(await readFile(join(root, take.file))), take.sha256)
      at += take.duration
    }
    assert.equal(at * 24, data.movie.frames)
  }
  assert.equal(sha(await readFile(join(root, 'film.mp4'))), data.movie.sha256)
}
assert.equal(data.records.length, collections.flatMap((g) => g.views).length)
if (data.samples)
  assert.equal(
    data.records.filter((r) => r.images.path).length,
    collections.flatMap((g) => g.trace).length,
  )
assert.ok(data.records.every((r) => r.images.before.delta.max > 10 && r.images.live.delta.max === 0))
for (const row of data.records) {
  const previous = highlands ? row.images.before : row.images.legacy
  if (highlands) {
    const { lighting, ...env } = row.images.relit.environment
    assert.deepEqual(previous.environment, env)
    assert.deepEqual(lighting, { direct: 1, sky: 1, bounce: 1 })
    assert.equal(row.plainSHA256, previous.sha256)
    for (const pass of ['before', 'plain'])
      assert.deepEqual(row.repeats[pass].slice(-2), [previous.sha256, previous.sha256])
    assert.ok(row.note?.length > 20)
  } else assert.deepEqual(previous.environment, row.images.relit.environment)
  assert.equal(previous.exposure, row.images.relit.exposure)
  assert.equal(previous.gap, row.images.relit.gap)
  assert.ok(row.lightDelta.mean > 0 && row.lightDelta.max > 1, row.key)
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
const folder = join(root, 'checks')
await mkdir(folder, { recursive: true })
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
      offline: true,
    })
    page.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (!/^(file|data):/.test(r.url())) errors.push(r.url())
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const ready = async (key) => {
      await page.waitForFunction((key) => {
        const img = document.querySelector('#second')
        return (
          location.hash === '#' + key &&
          document.querySelector('#loading').hidden &&
          img.complete &&
          img.naturalWidth > 0
        )
      }, key)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }
    const valid = () =>
      page.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0))
    await page.goto(pathToFileURL(join(root, 'index.html')).href)
    await ready(first)
    assert.equal(await page.locator('#movie').isVisible(), !!data.movie)
    if (data.movie) assert.equal(await page.locator('#movie').getAttribute('href'), 'film.mp4')
    const method = await page.locator('details').textContent()
    assert.ok(method.includes(base.slice(0, 7)))
    if (highlands) {
      assert.ok(!method.includes('bc8b40e'))
      assert.match(method, /기본 지표와 바위/)
      assert.match(await page.title(), /산맥의 표면/)
    }
    await page.screenshot({ path: join(folder, width + '-viewer.png'), fullPage: true })
    const area = await page.locator('#mix').boundingBox()
    await page.mouse.move(area.x + area.width * 0.385, area.y + area.height / 2)
    await page.mouse.down()
    await page.mouse.move(area.x + area.width * 0.72, area.y + area.height / 2, { steps: 8 })
    await page.mouse.up()
    const cut = Number(await page.locator('#mix').inputValue())
    assert.ok(cut > 690 && cut < 750)
    await button('B').click()
    assert.equal(await page.locator('#mix').inputValue(), '0')
    await button('비교').click()
    assert.equal(Number(await page.locator('#mix').inputValue()), cut)
    await button('두 화면 바꾸기').click()
    assert.equal(await page.locator('#right').inputValue(), 'before')
    await button('두 화면 바꾸기').click()
    if (data.samples) {
      await page.locator('#right').selectOption('path')
      await ready(first)
      assert.ok(
        (await page.locator('#second').getAttribute('src')).endsWith(data.records[0].images.path.file),
      )
      await page.locator('#left').selectOption('live')
      await ready(first)
      await page.locator('summary').click()
      assert.match(await page.locator('#facts').innerText(), /평균 RGB/)
      await page.locator('summary').click()
    }
    for (const row of data.records) {
      if ((await page.locator('#location').innerText()) !== row.place) await button(row.place).click()
      await button(row.shot.label).click()
      await ready(row.key)
      await page.waitForFunction(() => [...document.images].every((i) => i.complete))
      assert.ok(await valid(), row.key)
      if (highlands) {
        const take = data.movie?.takes?.[row.key]
        const link = page.locator('#take')
        assert.equal(await link.evaluate((el) => el.hidden), !take)
        if (take) {
          assert.equal(await link.locator('[download]').getAttribute('href'), take.file)
          const segment = 'film.mp4#t=' + take.start + ',' + (take.start + take.duration)
          assert.equal(await link.locator('a').first().getAttribute('href'), segment)
        }
      }
      for (const channel of Object.keys(modes).filter(
        (id) => !['before', 'live', 'path'].includes(id),
      )) {
        await page.locator('#left').selectOption(channel)
        await ready(row.key)
        const file = await page.locator('#first').getAttribute('src')
        assert.ok(file.endsWith(row.images[channel].file))
      }
    }
    await button('다음 시점').click()
    await ready(first)
    await button('이전 시점').click()
    await ready(last)
    if (width > 1000) {
      await button('전체 화면').click()
      await button('전체 화면 닫기').click()
    }
    await page.close()
    console.log(
      width + ' × ' + height,
      'offline, compare, original PNGs, ' + data.records.length + ' poses',
    )
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
