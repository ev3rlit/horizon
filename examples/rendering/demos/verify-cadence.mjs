// Two static production builds, each served at a URL ending in /rendering/demos/.
// Only the image comparison overrides RAF. The interval runs use the browser clock.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const [before, after, api = 'webgpu', ...ids] = process.argv.slice(2)
assert.ok(before && after && ['webgpu', 'webgl2'].includes(api))
const cases = ids.length ? ids : ['D08', 'D19', 'D06']
const dir = join(process.env.DEMO_OUT ?? 'artifacts/demo-qa/cadence', api)
mkdirSync(dir, { recursive: true })
const browser = await chromium.launch({
  ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
// The app may skip browser frames when a GPU fence is pending. Drive its clock from
// completed renders rather than browser callbacks, including callbacks used by Playwright.
function fixedClock() {
  const raf = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (cb) =>
    raf(() => cb(1000 + Number(document.body?.dataset.frames || 0) * (1000 / 60)))
  const send = (type) =>
    window.dispatchEvent(
      new KeyboardEvent(type, { code: 'KeyW', key: 'w', bubbles: true, cancelable: true }),
    )
  const watch = new MutationObserver(() => {
    const n = Number(document.body?.dataset.frames)
    if (n === 12) send('keydown')
    if (n === 28) {
      watch.disconnect()
      send('keyup')
      document.querySelector('#pause').click()
    }
  })
  watch.observe(document, { attributes: true, subtree: true, attributeFilter: ['data-frames'] })
}
async function sample(base, id, name, fixed) {
  const prefix = join(dir, id + '-' + name)
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.setDefaultTimeout(60000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|INVALID_OPERATION/.test(m.text()))
      errors.push(m.text().slice(0, 300))
  })
  async function file(selector, suffix) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()])
    const path = prefix + suffix
    await download.saveAs(path)
    return readFileSync(path)
  }
  try {
    if (fixed) await page.addInitScript(fixedClock)
    const url = new URL(base)
    url.search = new URLSearchParams({
      api,
      d: id,
      h: 720,
      ...(id === 'D08' ? { shot: 'sunset' } : {}),
    }).toString()
    await page.goto(url.href)
    await page.waitForFunction(
      (n) => document.body.dataset.error || Number(document.body.dataset.frames) >= n,
      fixed ? 28 : 155,
    )
    assert.equal(await page.locator('body').getAttribute('data-error'), null)
    if (fixed) await page.locator('#pause[aria-label="계속하기"]').waitFor()
    await page.mouse.move(510, 310)
    await page.mouse.move(520, 315)
    await page.locator('#tools').click()
    if (!fixed) {
      const input = JSON.parse(await file('#save', '-inputs.json'))
      assert.deepEqual(errors, [])
      assert.deepEqual([input.id, input.api, input.size], [id, api, [1280, 720]])
      const ms = input.intervals.slice(30, 150)
      assert.equal(ms.length, 120)
      assert.ok(ms.every((v) => v > 0))
      console.log(
        id,
        name,
        'FPS',
        (120000 / ms.reduce((a, b) => a + b, 0)).toFixed(2),
        'P95',
        ms.toSorted((a, b) => a - b)[113].toFixed(2),
      )
      return
    }
    // The native capture path redraws once while paused with dt=0. Validate this
    // frame as well as all 28 runtime ticks before doing any pixel arithmetic.
    const png = PNG.sync.read(await file('#snap', '.png'))
    const input = JSON.parse(await file('#save', '-inputs.json'))
    const { time, eye, target, fov, plan } = await page
      .locator('#info')
      .evaluate((el) => JSON.parse(el.textContent))
    assert.deepEqual(errors, [])
    assert.deepEqual([input.id, input.api], [id, api])
    assert.deepEqual([png.width, png.height], input.size)
    assert.deepEqual(input.size, [1280, 720])
    assert.equal(input.ticks.length, 29)
    for (const [i, tick] of input.ticks.entries()) {
      const dt = i === 0 || i === 28 ? 0 : 1 / 60
      assert.ok(Math.abs(tick.dt - dt) < 1e-10, 'Unexpected dt at frame ' + (i + 1) + ': ' + tick.dt)
      assert.deepEqual(tick.keys, i >= 12 && i < 28 ? ['KeyW'] : [])
    }
    if (id === 'D08') assert.equal(input.ticks[0].action, '해질녘 물가')
    assert.equal(Number(time), 27 / 60)
    const pose = { time, eye, target, fov }
    assert.notDeepEqual(eye, input.events[0].eye, 'W did not move the camera')
    let mid = 0
    for (let i = 0; i < png.data.length; i += 4) {
      const y = 0.2126 * png.data[i] + 0.7152 * png.data[i + 1] + 0.0722 * png.data[i + 2]
      if (png.data[i + 3] > 0 && y >= 4 && y <= 251) mid++
    }
    assert.ok(mid > png.width * png.height * 0.01, 'blank image')
    return { pixels: png.data, pose, ticks: input.ticks, plan }
  } catch (error) {
    await page.screenshot({ path: prefix + '-error.jpg', timeout: 3500 }).catch(() => {})
    throw new Error([name, error.message, ...errors].join(' | '))
  } finally {
    await page.close()
  }
}
try {
  console.log(api, browser.version())
  for (const id of cases) {
    await sample(before, id, 'A0', false)
    await sample(after, id, 'B0', false)
    await sample(after, id, 'B1', false)
    await sample(before, id, 'A1', false)
    const a = await sample(before, id, 'before', true)
    const b = await sample(after, id, 'after', true)
    assert.deepEqual(a.ticks, b.ticks)
    assert.deepEqual(a.pose, b.pose)
    assert.equal(a.plan, b.plan)
    assert.ok(a.pixels.equals(b.pixels), id + ' pixel mismatch. Compare the saved PNGs.')
    console.log(id, 'same RGBA')
  }
} finally {
  await browser.close()
}
