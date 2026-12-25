// Exercise the *delivered* offline page, recording actual WebGL submissions
// and read-back images. No texture, geometry or camera shim in this test.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'

const root = process.argv[2] ?? 'artifacts/reference/polar-relay'
const digest = (b) => createHash('sha256').update(b).digest('hex')
const hash = async (name) => digest(await readFile(join(root, name)))
const out = (name, data) => writeFile(join(root, name), data)
const round = (n) => +n.toFixed(6)
function imageErrors(a, b, contact) {
  const { width: w, height: h, data: x } = PNG.sync.read(a)
  const { width, height, data: y } = PNG.sync.read(b)
  assert.equal(width, w)
  assert.equal(height, h)
  const n = w * h
  const histogram = new Uint32Array(256)
  let sum = 0,
    worst = 0,
    above8 = 0,
    above32 = 0,
    changed = 0,
    ssim = 0,
    tiles = 0
  let minX = w,
    minY = h,
    maxX = -1,
    maxY = -1,
    remote = 0
  // Non-overlapping 8x8 tiles, in display-space luma. Keep the counts
  // of outliers too: a large blue sky can otherwise mask a broken detail.
  for (let j = 0; j < h; j += 8)
    for (let i = 0; i < w; i += 8) {
      let a = 0,
        b = 0,
        aa = 0,
        bb = 0,
        ab = 0,
        m = 0
      for (let v = j; v < Math.min(h, j + 8); v++)
        for (let u = i; u < Math.min(w, i + 8); u++) {
          const k = 4 * (u + v * w)
          let delta = 0
          for (let c = k; c < k + 3; c++) {
            const e = Math.abs(x[c] - y[c])
            sum += e
            if (e > delta) delta = e
          }
          const l = 0.2126 * x[k] + 0.7152 * x[k + 1] + 0.0722 * x[k + 2]
          const r = 0.2126 * y[k] + 0.7152 * y[k + 1] + 0.0722 * y[k + 2]
          a += l
          b += r
          aa += l * l
          bb += r * r
          ab += l * r
          m++
          histogram[delta]++
          worst = Math.max(worst, delta)
          if (delta > 0) changed++
          if (delta > 8) {
            above8++
            if (contact && Math.hypot(u - contact[0] * w, v - contact[1] * h) > 160) remote++
            minX = Math.min(minX, u)
            minY = Math.min(minY, v)
            maxX = Math.max(maxX, u)
            maxY = Math.max(maxY, v)
          }
          if (delta > 32) above32++
        }
      a /= m
      b /= m
      const variance = aa / m - a * a + bb / m - b * b
      ssim +=
        ((2 * a * b + 6.5025) * (2 * (ab / m - a * b) + 58.5225)) /
        ((a * a + b * b + 6.5025) * (variance + 58.5225))
      tiles++
    }
  const percentile = (p) => {
    let sum = 0
    for (let k = 0; k < 256; k++) if ((sum += histogram[k]) >= n * p) return k
  }
  return {
    mae: round(sum / (3 * n)),
    ssim: round(ssim / tiles),
    changed,
    above8,
    above32,
    fractionAbove8: round(above8 / n),
    p99: percentile(0.99),
    p999: percentile(0.999),
    worst,
    boxAbove8: above8 ? [minX, minY, maxX, maxY] : null,
    remote: contact ? remote : undefined,
  }
}

const browser = await chromium.launch({
  chromiumSandbox: true,
  executablePath: process.env.CHROMIUM_PATH,
})
const issues = []
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1440, height: 980 } })
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) issues.push(r.url())
  })
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('GL_INVALID')) issues.push(m.text())
  })
  const result = {
    browser: browser.version(),
    plan: await hash('level.json'),
    file: await hash('level.html'),
    views: {},
  }
  await page.goto(pathToFileURL(join(root, 'level.html')).href)
  const canvas = page.locator('canvas')
  const rev = () => canvas.getAttribute('data-frame')
  const stats = async () => JSON.parse(await canvas.getAttribute('data-stats'))
  const wait = async (before) => {
    await page.waitForFunction((t) => {
      const load = document.querySelector('#load')
      const f = document.querySelector('canvas').dataset.frame
      return (f && f !== t) || (!load.hidden && !load.innerText.includes('지도를 불러오고'))
    }, before)
    assert.equal(await page.locator('#load').isVisible(), false, await page.locator('#load').innerText())
    return stats()
  }
  const click = async (selector) => {
    const before = await rev()
    await page.locator(selector).click()
    return wait(before)
  }
  const shot = async () =>
    Buffer.from(await canvas.evaluate((c) => c.toDataURL().split(',')[1]), 'base64')
  const paint = async (key) => click('[data-view="' + key + '"]')
  const first = await wait(null)
  assert.equal(first.width, 1620)
  assert.equal(first.height, 929)
  const keys = await page.locator('[data-view]').evaluateAll((ns) => ns.map((n) => n.dataset.view))
  assert.equal(keys.length, 7)
  await page.screenshot({ path: join(root, 'level-desktop.png'), fullPage: true })
  for (const key of keys) {
    const auto = key === 'main' ? first : await paint(key)
    const a = await shot()
    const original = await click('#full')
    const b = await shot()
    const rerun = await click('#auto')
    assert.equal(rerun.geometryBytes, 0)
    const repeat = await shot()
    if (digest(a) !== digest(repeat)) {
      await out('repeat-' + key + '-before.png', a)
      await out('repeat-' + key + '-after.png', repeat)
      console.log('repeat', key, imageErrors(a, repeat))
    }
    assert.equal(digest(a), digest(repeat), 'camera/LOD must be repeatable')
    assert.equal(auto.original, original.triangles)
    assert.equal(auto.fullModules, original.modules)
    assert.ok(auto.cache.written <= auto.cache.allocated)
    assert.ok(auto.triangles < original.triangles && auto.modules > 0)
    assert.equal(auto.calls, auto.multi ? 2 : auto.groups + 1)
    const errors = imageErrors(a, b)
    assert.ok(
      errors.ssim >= 0.995 && errors.mae <= 0.2 && errors.above32 < 0.002 * auto.width * auto.height,
      key + ' detail regression ' + JSON.stringify(errors),
    )
    const reduced = round(1 - auto.triangles / original.triangles)
    Object.assign(result.views, {
      [key]: { auto, original, reduced, errors, images: { auto: digest(a), original: digest(b) } },
    })
    await out('level-' + key + '.png', a)
    await out('level-' + key + '-source.png', b)
    console.log(
      key,
      auto.triangles,
      '/',
      original.triangles,
      errors.mae,
      errors.ssim,
      errors.above8,
      errors.above32,
    )
  }
  const snow = await paint('snow')
  const withPrints = await shot()
  const rectangle = await canvas.boundingBox()
  const at = (s, t) => [rectangle.x + rectangle.width * s, rectangle.y + rectangle.height * t]
  const clear = await click('#fresh')
  const clean = await shot()
  assert.equal(clear.stepBytes - snow.stepBytes, 768 * 4096 * 2)
  assert.equal(await page.locator('#count').innerText(), '0걸음')
  assert.notEqual(digest(withPrints), digest(clean))
  await page.locator('#step').click()
  const start = await rev()
  await page.mouse.click(...at(0.54, 0.64))
  const step = await wait(start)
  assert.equal(await page.locator('#count').innerText(), '1걸음')
  assert.equal(step.geometryBytes, 0)
  assert.equal(step.transformBytes, 0)
  const bytes = step.stepBytes - clear.stepBytes
  assert.ok(bytes > 0 && bytes <= 4096)
  const boot = await shot()
  const impact = imageErrors(clean, boot, [0.54, 0.64])
  assert.ok(impact.above8 > 200 && impact.above8 < 80000)
  assert.ok(impact.remote <= 0.01 * impact.above8, 'footprint moved outside the contact area')
  console.log('contact', impact)
  await out('level-step.png', boot)
  await out('level-fresh.png', clean)
  await page.mouse.move(...at(0.23, 0.89))
  await page.mouse.down()
  await page.mouse.move(...at(0.58, 0.27), { steps: 16 })
  await page.mouse.up()
  assert.ok(parseInt(await page.locator('#count').innerText(), 10) >= 4)
  const dragCount = parseInt(await page.locator('#count').innerText(), 10)
  await out('level-trail.png', await shot())
  await click('#restore')
  assert.equal(digest(await shot()), digest(withPrints))
  await paint('main')
  const f = await rev()
  await page.mouse.click(...at(0.24, 0.36)) // wall
  await page.mouse.click(...at(0.75, 0.06)) // sky
  await page.evaluate(() => new Promise(requestAnimationFrame))
  assert.equal(await rev(), f)
  const before = await rev()
  await page.locator('#amount').fill('0')
  await wait(before)
  const dry = await shot()
  assert.notEqual(digest(dry), result.views.main.images.auto)
  await out('level-dry.png', dry)
  const dryRev = await rev()
  await page.mouse.click(...at(0.48, 0.89))
  assert.equal(await rev(), dryRev)
  await page.locator('#amount').fill('100')
  await wait(dryRev)
  assert.equal(digest(await shot()), result.views.main.images.auto)
  await paint('snow')
  await click('#fresh')
  await page.locator('#look').click()
  await page.keyboard.down('w')
  try {
    await page.waitForFunction(() => parseInt(document.querySelector('#count').innerText, 10) >= 3)
  } finally {
    await page.keyboard.up('w')
  }
  const distance = await rev()
  await page.keyboard.press('r')
  await wait(distance)
  const walked = await shot()
  assert.notEqual(digest(clean), digest(walked))
  const walkedCount = parseInt(await page.locator('#count').innerText(), 10)
  const pressRev = await rev()
  await page.mouse.move(...at(0.46, 0.53))
  await page.mouse.wheel(0, -227)
  await wait(pressRev)
  assert.notEqual(digest(await shot()), digest(walked))
  await page.keyboard.press('r')
  await page.waitForFunction(
    (n) => document.querySelector('canvas').dataset.frame !== n,
    String(Number(pressRev) + 1),
  )
  assert.equal(digest(await shot()), digest(walked))
  await click('#fresh')
  await click('#walk')
  assert.equal(new URL(page.url()).hash, '#walk')
  const position = async () => JSON.parse(await canvas.getAttribute('data-position'))
  const from = await position()
  for (let i = 0; i < 5; i++) await click('[data-move=w]')
  const to = await position()
  assert.ok(from[2] - to[2] > 3)
  assert.equal(await page.locator('#count').innerText(), '5걸음')
  await click('#turn')
  await page.screenshot({ path: join(root, 'level-walk.png'), fullPage: true })
  await click('#exit')
  assert.equal(await page.locator('#controls').isVisible(), false)
  await page.evaluate(() => (location.hash = 'walk'))
  await page.locator('#controls').waitFor({ state: 'visible' })
  await page.keyboard.down('ArrowUp')
  try {
    await page.waitForFunction(() => parseFloat(document.querySelector('#travel').textContent) > 0.8)
  } finally {
    await page.keyboard.up('ArrowUp')
  }
  assert.ok((await position())[2] < from[2] - 0.75)
  result.walk = { from, to, arrow: await position() }
  result.snow = {
    stepBytes: bytes,
    impact,
    dragCount,
    walkedCount,
    frameBytes: step.transformBytes + step.geometryBytes + bytes,
  }
  for (const width of [1440, 960, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width >= 960 ? 960 : 844 })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      'overflow at ' + width,
    )
    if (width === 390) await page.screenshot({ path: join(root, 'level-mobile.png'), fullPage: true })
  }
  assert.deepEqual(issues, [])
  assert.ok(result.views.main.reduced > 0.7)
  console.log('snow', JSON.stringify(result.snow))
  await out('level-check.json', JSON.stringify(result, null, 2) + '\n')
} finally {
  await browser.close()
}
