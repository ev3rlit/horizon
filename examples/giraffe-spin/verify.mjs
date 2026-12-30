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
  // Read the actual GPU faces. Pair borders by their 3D directions, since
  // some edges run in opposite directions in the WebGL cube convention.
  const seams = await pc.locator('#scene').evaluate((canvas) => {
    const gl = canvas.getContext('webgl2')
    const saved = gl.getParameter(gl.ACTIVE_TEXTURE)
    const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)
    gl.activeTexture(gl.TEXTURE2)
    const cube = gl.getParameter(gl.TEXTURE_BINDING_CUBE_MAP)
    const fb = gl.createFramebuffer()
    const borders = new Map()
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb)
    let diffs = 0,
      pairs = 0,
      range = 0
    const n = 512,
      m = n - 1
    try {
      for (let f = 0; f < 6; f++) {
        gl.framebufferTexture2D(
          gl.READ_FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_CUBE_MAP_POSITIVE_X + f,
          cube,
          0,
        )
        if (!cube || gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
          throw Error('Missing sky face ' + f)
        const pixels = new Uint8Array(n * n * 4)
        gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        for (let j = 1; j < m; j++)
          for (const [x, y] of [
            [0, j],
            [m, j],
            [j, 0],
            [j, m],
          ]) {
            const u = 2 * x - m,
              v = 2 * y - m
            const key = [
              [m, -v, -u],
              [-m, -v, u],
              [u, m, v],
              [u, -m, -v],
              [u, -v, m],
              [-u, -v, -m],
            ][f].join('/')
            const i = (x + y * n) * 4,
              prev = borders.get(key)
            if (pixels[i + 3] !== 255) throw Error('Incomplete sky')
            range = Math.max(range, pixels[i + 2] - pixels[i])
            if (!prev) borders.set(key, pixels.slice(i, i + 3))
            else {
              for (let c = 0; c < 3; c++) diffs += Math.abs(prev[c] - pixels[i + c])
              pairs++
              borders.delete(key)
            }
          }
      }
      return { missing: borders.size, pairs, mean: diffs / (pairs * 3), range }
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read)
      gl.deleteFramebuffer(fb)
      gl.activeTexture(saved)
    }
  })
  assert.equal(seams.missing, 0)
  assert.equal(seams.pairs, 12 * 510)
  assert.ok(seams.range > 60 && seams.mean < 5, JSON.stringify(seams))
  console.log('Cubemap', seams)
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
  async function eat(page, touch = false) {
    const control = page.locator('#eat')
    if (touch) await control.tap()
    else await page.keyboard.press('e')
    await control.getByText('풀 뜯기').waitFor({ timeout: 3500 })
    if (!touch) {
      await page.keyboard.press('p')
      await page.keyboard.press('Space')
      assert.equal(await control.locator('span').innerText(), '풀 뜯기')
      await page.keyboard.press('p')
    }
    await control.getByText('냠냠').waitFor({ timeout: 7500 })
    await capture(page, touch ? 'mobile-graze' : 'graze')
    assert.doesNotMatch(await page.locator('body').innerText(), /[0-9%]/)
    await control.getByText('먹기').waitFor({ timeout: 7500 })
    await page.waitForTimeout(880)
    await capture(page, touch ? 'mobile-growing' : 'growing')
    assert.equal(await page.locator('meter,progress,[role="progressbar"],[role="meter"]').count(), 0)
    assert.doesNotMatch(await page.locator('body').innerText(), /[0-9%]/)
  }
  async function jump(page, touch = false) {
    const active = page.locator('#jump.active')
    if (touch) await page.locator('#jump').tap()
    else await page.keyboard.press('Space')
    await active.waitFor({ timeout: 3000 })
    await page.waitForTimeout(440)
    assert.equal(await page.locator('#eat span').innerText(), '먹기')
    assert.equal(await active.count(), 1)
    await capture(page, touch ? 'mobile-jump' : 'jump')
    await active.waitFor({ state: 'hidden', timeout: 5000 })
  }
  await jump(pc)
  await eat(pc)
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
  await jump(mobile, true)
  await eat(mobile, true)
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
