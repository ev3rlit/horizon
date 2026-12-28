// Image comparison only. Advance the simulation by frame number so sky, jitter and camera
// are the same on both paths. Real-time measurements use verify-geometry.mjs separately.
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'

const gallery = process.env.DEMO_BASE || 'http://127.0.0.1:5198/rendering/demos/'
const out = process.env.DEMO_OUT || 'artifacts/demo-qa/geometry/images'
const height = Number(process.argv[2] ?? 1080)
const width = Math.round((height * 16) / 9)
const stop = 121
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
async function draw(path) {
  const page = await browser.newPage({ viewport: { width, height } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' || /GPUValidationError/.test(message.text()))
      errors.push(message.text().slice(0, 400))
  })
  try {
    await page.addInitScript((stop) => {
      const raf = window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame = (callback) =>
        raf(() => {
          const frame = Number(document.body?.dataset.frames ?? 0)
          if (frame < stop) callback(((frame + 1) * 1000) / 60)
          else window.finished = true
        })
    }, stop)
    await page.goto(gallery + '?api=webgpu&d=D01&h=' + height + '&vg=' + path)
    await page.addStyleTag({ content: '#stage > :not(#screen) {visibility:hidden!important}' })
    await page.waitForFunction(() => window.finished || document.body.dataset.error, null, {
      timeout: 90000,
      polling: 100,
    })
    const frame = await page.evaluate(() => ({
      info: JSON.parse(document.querySelector('#info').textContent || '{}'),
      frames: +document.body.dataset.frames,
      error: document.body.dataset.error,
    }))
    assert.deepEqual(errors, [])
    assert.equal(frame.error, undefined)
    assert.equal(frame.frames, stop)
    assert.equal(frame.info.geometry.path, path)
    const image = await page.screenshot({ path: join(out, path + '.png') })
    return { state: frame.info, rgba: PNG.sync.read(image).data }
  } finally {
    await page.close()
  }
}

try {
  const a = await draw('gpu')
  const b = await draw('hybrid')
  for (const key of ['eye', 'target', 'fov', 'time', 'size', 'frame'])
    assert.deepEqual(a.state[key], b.state[key])
  assert.equal(a.state.geometry.selectedTriangles, b.state.geometry.selectedTriangles)
  assert.ok(b.state.geometry.rasterPixels > 0)
  assert.equal(a.rgba.length, 4 * width * height)
  assert.equal(a.rgba.length, b.rgba.length)
  let sum = 0,
    changed = 0,
    large = 0,
    peak = 0
  for (let i = 0; i < a.rgba.length; i += 4) {
    let delta = 0
    for (let c = 0; c < 3; c++) {
      const error = Math.abs(a.rgba[i + c] - b.rgba[i + c])
      sum += error
      delta = Math.max(delta, error)
    }
    if (delta > 0) changed++
    if (delta > 16) large++
    peak = Math.max(peak, delta)
  }
  const pixels = width * height
  const comparison = {
    width,
    height,
    frame: stop,
    pixels,
    meanAbsoluteChannelError: sum / (3 * pixels),
    changed,
    maxChannelError: peak,
    above16: large,
    above16Fraction: large / pixels,
  }
  const report = { chrome: browser.version(), comparison, gpu: a.state, hybrid: b.state }
  writeFileSync(join(out, 'comparison.json'), JSON.stringify(report, null, 2))
  console.log(comparison)
  // Catch erased or replaced camera attachments. This is a regression limit, not a perceptual score.
  assert.ok(comparison.above16Fraction < 0.02)
} finally {
  await browser.close()
}
