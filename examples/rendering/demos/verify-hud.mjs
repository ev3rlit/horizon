// DEMO_BASE=http://127.0.0.1:5199/rendering/demos/ node examples/rendering/demos/verify-hud.mjs webgpu 540
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { checkScans } from './scan-check.mjs'

const [api = 'webgpu', height = '540'] = process.argv.slice(2)
const base = process.env.DEMO_BASE || 'http://127.0.0.1:5198/rendering/demos/'
const out = process.env.DEMO_OUT || 'artifacts/demo-qa/hud/' + api
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
const report = { api, height, chrome: browser.version(), screens: [], motions: [], errors: [] }

async function open(id, options) {
  const page = await browser.newPage(options)
  page.setDefaultTimeout(55000)
  page.on('pageerror', (err) => report.errors.push(err.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|INVALID_OPERATION/.test(m.text()))
      report.errors.push(m.text().slice(0, 300))
  })
  await page.goto(base + '?api=' + api + '&d=' + id + '&h=' + height)
  await ready(page, id)
  return page
}

async function ready(page, id, full = false) {
  await page.waitForFunction((id) => {
    const { error, demo, frames } = document.body.dataset
    return !!error || (demo === id && Number(frames) >= 4)
  }, id)
  assert.equal(await page.locator('body').getAttribute('data-error'), null)
  assert.equal(new URL(page.url()).searchParams.get('d'), id)
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id ?? null), full ? 'stage' : null)
  assert.equal((await page.locator('body').innerText()).trim(), '')
  assert.deepEqual(report.errors, [])
}

async function screen(page, name) {
  // A CSS-stretched 16:9 surface can fill the viewport and still distort a portrait camera.
  await page.waitForFunction(() => {
    const c = document.querySelector('#screen canvas')
    return c && Math.abs(c.width - (c.height * innerWidth) / innerHeight) <= 2
  })
  // Resizing reallocates the surface before its new frame has been submitted.
  const frame = Number(await page.locator('body').getAttribute('data-frames'))
  await page.waitForFunction(
    (frame) => Number(document.body.dataset.frames) >= frame + 2 || !!document.body.dataset.error,
    frame,
  )
  assert.equal(await page.locator('body').getAttribute('data-error'), null)
  const state = await page.evaluate(() => {
    const c = document.querySelector('#screen canvas')
    const box = c.getBoundingClientRect()
    return {
      viewport: [innerWidth, innerHeight],
      pixels: [c.width, c.height],
      box: [box.x, box.y, box.width, box.height],
      fullscreen: document.fullscreenElement?.id === 'stage',
      text: document.body.innerText.trim(),
    }
  })
  report.screens.push({ name, ...state })
  if (name === 'D08-portrait') assert.deepEqual(state.viewport, [390, 844])
  if (name === 'D08-landscape') assert.deepEqual(state.viewport, [844, 390])
  assert.deepEqual(state.box, [0, 0, ...state.viewport])
  assert.equal(state.text, '')
  await page.screenshot({ path: join(out, name + '.jpg'), quality: 91 })
}

async function click(page, selector) {
  // A slow shader build may have outlasted the HUD's auto-hide delay.
  await page.mouse.move(50, 100)
  await page.mouse.move(60, 100)
  await page.locator(selector).click()
}

async function select(page, id) {
  await click(page, '#list')
  await page.locator('#catalogue').waitFor()
  const thumbs = page.locator('#catalogue a img')
  const ids = await thumbs.evaluateAll((images) =>
    images.map((img) => img.closest('a').ariaLabel.split(' ')[0]),
  )
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids.includes('D25') && ids.includes('D26'))
  await thumbs.evaluateAll((items) => Promise.all(items.map((img) => img.decode())))
  if (id === 'D04') await screen(page, 'catalogue')
  await click(page, '#catalogue a[aria-label^="' + id + ' "]')
  await ready(page, id, true)
  assert.equal(await page.locator('#catalogue').isVisible(), false)
  assert.match(
    await page.locator('#strip a[aria-current]').getAttribute('aria-label'),
    new RegExp('^' + id + ' '),
  )
}

async function explore(page, label, touch) {
  const pose = () =>
    page.evaluate(() => {
      const { eye, target } = JSON.parse(document.querySelector('#info').textContent)
      return { eye, target }
    })
  const start = await pose()
  for (const v of [start.eye, start.target]) assert.ok(v?.length === 3 && v.every(Number.isFinite))
  const point = (x, y) => ({ x, y, id: 1 })
  const dispatch = (type, at) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] })
  if (touch) {
    const box = await page.locator('#stick').boundingBox()
    assert.ok(box)
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await dispatch('touchStart', point(x, y))
    await dispatch('touchMove', point(x, y - 31))
  } else await page.keyboard.down('w')
  try {
    await page.waitForFunction((eye) => {
      const next = JSON.parse(document.querySelector('#info').textContent).eye
      return Math.hypot(next[0] - eye[0], next[2] - eye[2]) > 0.04
    }, start.eye)
  } finally {
    if (touch) await dispatch('touchEnd')
    else await page.keyboard.up('w')
  }
  const walked = await pose()
  if (touch) {
    await dispatch('touchStart', point(228, 380))
    await dispatch('touchMove', point(310, 330))
    await dispatch('touchEnd')
  } else {
    await page.mouse.move(520, 340)
    await page.mouse.down()
    await page.mouse.move(620, 290, { steps: 6 })
    await page.mouse.up()
  }
  // Compare normalized directions to rule out a moving camera that cannot look around.
  await page.waitForFunction((prior) => {
    const unit = ({ eye, target }) => {
      const v = target.map((n, i) => n - eye[i])
      return v.map((n) => n / Math.hypot(...v))
    }
    const a = unit(prior)
    const b = unit(JSON.parse(document.querySelector('#info').textContent))
    return Math.hypot(...b.map((n, i) => n - a[i])) > 0.1
  }, walked)
  report.motions.push({ label, start, walked, turned: await pose() })
  await screen(page, label)
}

try {
  const page = await open('D06', { viewport: { width: 1280, height: 720 } })
  await click(page, '#full')
  await page.waitForFunction(() => document.fullscreenElement?.id === 'stage')
  for (const [control, scene] of [
    ['#next', 'D01'],
    ['#prev', 'D06'],
  ]) {
    await click(page, control)
    await ready(page, scene, true)
  }
  await click(page, '#actions')
  await page.locator('#controls').waitFor()
  const buttons = page.locator('#controls button')
  assert.equal(await buttons.count(), 9)
  assert.equal(await page.locator('#controls button[aria-label] svg').count(), 9)
  await screen(page, 'controls')
  await buttons.first().click()
  await page.waitForFunction(() => document.querySelector('#metrics').textContent.includes('닫힘'))
  if (await page.locator('#controls').isVisible()) await click(page, '#actions')
  await page.locator('#controls').waitFor({ state: 'hidden' })
  await explore(page, 'D06-desktop')
  const camera = () =>
    page.evaluate(() => {
      const { eye, target, fov } = JSON.parse(document.querySelector('#info').textContent)
      return { eye, target, fov }
    })
  const start = await camera()
  await page.mouse.wheel(0, -180)
  await page.waitForFunction(
    (fov) => JSON.parse(document.querySelector('#info').textContent).fov < fov,
    start.fov,
  )
  const zoomed = await camera()
  await click(page, '#tools')
  await click(page, '#replay')
  await page.locator('#pause[aria-label="계속하기"]').waitFor()
  assert.deepEqual(await camera(), zoomed)
  report.replayed = zoomed
  await click(page, '#pause')
  await select(page, 'D04')
  await checkScans(page, select, click, api)
  await select(page, 'D08')
  await explore(page, 'D08-desktop')
  // Passage has its own window and keyboard input. Navigate out of it from the child.
  await click(page, '#strip a[aria-label^="D13 "]')
  const passage = page.frameLocator('iframe')
  const walker = passage.locator('canvas[data-mode="walk"]')
  await walker.waitFor()
  assert.equal((await passage.locator('body').innerText()).trim(), '')
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id), 'stage')
  await click(page, '#tools')
  await click(page, '#tools')
  const from = await walker.getAttribute('data-position')
  await page.keyboard.down('w')
  await page.waitForFunction((from) => {
    const c = document.querySelector('iframe').contentDocument.querySelector('canvas')
    return c.dataset.position && c.dataset.position !== from
  }, from)
  await page.keyboard.up('w')
  report.passage = { from, to: await walker.getAttribute('data-position') }
  await page.keyboard.press('PageDown')
  await ready(page, 'D19', true)
  await page.keyboard.press('PageDown')
  await ready(page, 'D20', true)
  await click(page, '#full')
  await page.waitForFunction(() => !document.fullscreenElement)
  await page.close()

  const mobile = await open('D08', {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  const touch = await mobile.context().newCDPSession(mobile)
  await explore(mobile, 'D08-portrait', touch)
  await mobile.setViewportSize({ width: 844, height: 390 })
  await screen(mobile, 'D08-landscape')
  await mobile.close()
  assert.deepEqual(report.errors, [])
  console.log(
    api,
    'HUD OK',
    report.screens.length,
    'screens,',
    report.motions.length,
    'walk + look checks',
  )
} catch (error) {
  report.errors.push(error.message)
  for (const context of browser.contexts()) {
    for (const page of context.pages()) {
      await page.screenshot({ path: join(out, 'hud-error.jpg'), timeout: 4000 }).catch(() => {})
    }
  }
  throw error
} finally {
  writeFileSync(join(out, 'hud.json'), JSON.stringify(report, null, 2) + '\n')
  await browser.close()
}
