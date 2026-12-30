// Interactive check against the distributed HTML. Optionally provide a
// local HTTP URL and a directory for comparison frames.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'

const site = process.env.URL_TO_TEST || new URL('index.html', import.meta.url).href
const out = process.env.CAPTURE
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
const errors = []
try {
  async function open(viewport, hasTouch = false) {
    const page = await browser.newPage({ viewport, hasTouch, isMobile: hasTouch, deviceScaleFactor: 1 })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (r.url() !== site && !r.url().startsWith('data:')) errors.push(r.url())
    })
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.goto(site)
    await page.waitForSelector('#loading', { state: 'hidden', timeout: 18000 })
    return page
  }
  async function capture(page, name) {
    const error = await page.locator('#scene').evaluate((c) => c.getContext('webgl2').getError())
    assert.equal(error, 0)
    if (out) await page.screenshot({ path: join(out, name + '.jpg'), quality: 92 })
  }
  const pc = await open({ width: 1220, height: 760 })
  const kb = pc.keyboard
  const next = () => pc.locator('#evolve span').innerText()
  const particles = () =>
    pc.locator('#fx').evaluate((c) =>
      c
        .getContext('2d')
        .getImageData(0, 0, c.width, c.height)
        .data.some((x) => x),
    )
  assert.equal(await next(), '진화')
  await capture(pc, 'baby')
  await kb.down('w')
  await pc.waitForTimeout(1000)
  await kb.down('Shift')
  await pc.waitForTimeout(1300)
  assert.equal(await pc.locator('kbd.down').count(), 2)
  await capture(pc, 'running')
  await kb.down('f')
  await kb.down('f')
  await kb.up('f')
  await pc.waitForTimeout(630)
  assert.equal(await next(), '회귀')
  assert.ok(await particles())
  await capture(pc, 'spin')
  await kb.up('w')
  await kb.up('Shift')
  await pc.waitForTimeout(1800)
  assert.ok(!(await particles()))
  await capture(pc, 'adult')
  for (const key of ['a', 's', 'd']) {
    await kb.down(key)
    await pc.waitForTimeout(700)
    await kb.up(key)
  }
  await pc.locator('#pause').click()
  await kb.press('f')
  assert.equal(await next(), '회귀')
  await pc.locator('#pause').click()
  await kb.press('f')
  await pc.waitForTimeout(680)
  await capture(pc, 'back')
  await pc.waitForTimeout(1530)
  assert.equal(await next(), '진화')
  assert.ok(!(await particles()))
  await pc.mouse.move(650, 370)
  await pc.mouse.down()
  await pc.mouse.move(830, 416, { steps: 6 })
  await pc.mouse.up()
  await pc.mouse.wheel(0, 155)
  await capture(pc, 'camera')
  await pc.locator('#reset').click()
  await pc.locator('#evolve').click()
  await pc.waitForTimeout(340)
  await kb.press('f')
  await pc.waitForTimeout(2000)
  assert.equal(await next(), '진화')
  await capture(pc, 'calf')
  await pc.close()
  const mobile = await open({ width: 390, height: 844 }, true)
  await capture(mobile, 'mobile')
  const stick = await mobile.locator('#pad').boundingBox()
  assert.ok(stick && stick.width > 0)
  const cdp = await mobile.context().newCDPSession(mobile)
  const point = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2 }
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', [point])
  await touch('touchMove', [{ x: point.x, y: point.y - 44 }])
  assert.match(await mobile.locator('#nub').getAttribute('style'), /translate/)
  await mobile.waitForTimeout(520)
  await touch('touchEnd', [])
  await mobile.locator('#evolve').tap()
  await mobile.waitForTimeout(690)
  await capture(mobile, 'mobile-spin')
  await mobile.waitForTimeout(1600)
  assert.equal(await mobile.locator('#evolve span').innerText(), '회귀')
  await capture(mobile, 'mobile-adult')
  assert.deepEqual(errors, [])
  console.log('PASS desktop, touch, WebGL 2, no external requests', site)
} finally {
  await browser.close()
}
