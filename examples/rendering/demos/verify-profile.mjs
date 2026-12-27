// DEMO_BASE=http://127.0.0.1:5198/rendering/demos/ node examples/rendering/demos/verify-profile.mjs webgpu 540
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const [api = 'webgpu', height = '540'] = process.argv.slice(2)
assert.ok(['webgpu', 'webgl2'].includes(api))
const base = process.env.DEMO_BASE || 'http://127.0.0.1:5198/rendering/demos/'
const out = process.env.DEMO_OUT || 'artifacts/demo-qa/profile/' + api
mkdirSync(out, { recursive: true })

// Recompute the values from the downloaded frame records, independent of the live HUD.
function verify({ samples, summary }) {
  assert.ok(samples.length > 0 && samples.length <= 120)
  for (const [i, sample] of samples.entries()) {
    for (const key of ['ms', 'cpu', 'wait', 'draws', 'triangles', 'passes', 'frame'])
      assert.ok(Number.isFinite(sample[key]) && sample[key] >= 0, key + ' at ' + i)
    assert.ok(sample.ms > 0 && sample.passes > 0)
    assert.ok(sample.gpu === null || (Number.isFinite(sample.gpu) && sample.gpu >= 0))
    if (i) assert.ok(sample.frame > samples[i - 1].frame, 'duplicate or reversed frame ' + i)
  }
  const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length
  const close = (key, expected) => {
    assert.ok(
      Number.isFinite(summary[key]) && Math.abs(summary[key] - expected) < 1e-6,
      key + ' expected ' + expected + ', received ' + summary[key],
    )
  }
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b)
  close('fps', 1000 / mean(ms))
  close('p95', ms[Math.ceil(ms.length * 0.95) - 1])
  close('cpu', mean(samples.map((s) => s.cpu)))
  close('wait', mean(samples.map((s) => s.wait)))
  const gpu = samples.map((s) => s.gpu).filter((value) => value !== null)
  assert.equal(summary.gpuSamples, gpu.length)
  if (gpu.length) close('gpu', mean(gpu))
  else assert.equal(summary.gpu, null)
  assert.ok(summary.cpu > 0)
}

const browser = await chromium.launch({
  ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
page.setDefaultTimeout(60000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() === 'error' || /GPUValidationError|INVALID_OPERATION/.test(m.text()))
    errors.push(m.text().slice(0, 300))
})
const panel = page.locator('#profiler')
async function click(selector) {
  await page.mouse.move(550, 315)
  await page.mouse.move(565, 320)
  await page.locator(selector).click()
}
async function open(id, enabled) {
  const url = new URL(base)
  url.search = new URLSearchParams({
    api,
    h: height,
    d: id,
    ...(enabled ? { profile: '1' } : {}),
  }).toString()
  await page.goto(url.href)
  await page.waitForFunction((id) => {
    const { error, demo, frames } = document.body.dataset
    if (error) throw Error(error)
    return demo === id && Number(frames) >= 6
  }, id)
}
async function enabled(value) {
  await panel.waitFor({ state: value ? 'visible' : 'hidden' })
  assert.equal(await page.locator('#profile').getAttribute('aria-pressed'), String(value))
  if (!value) {
    assert.equal((await page.locator('body').innerText()).trim(), '')
    assert.equal(Number(await panel.getAttribute('data-samples')), 0)
  }
}
async function collect(id, n) {
  await page.waitForFunction(
    ({ id, n }) => {
      const { error, demo } = document.body.dataset
      if (error) throw Error(error)
      return demo === id && Number(document.querySelector('#profiler').dataset.samples) >= n
    },
    { id, n },
  )
  await enabled(true)
  assert.match(await panel.innerText(), /FPS/i)
  assert.match(await panel.innerText(), /P95/i)
  assert.deepEqual(errors, [])
}
async function save(id) {
  const pending = page.waitForEvent('download')
  await click('#profile-save')
  const path = join(out, id + '.json')
  await (await pending).saveAs(path)
  const data = JSON.parse(readFileSync(path, 'utf8'))
  assert.equal(data.id, id)
  assert.equal(data.api, api)
  assert.equal(data.gpuSource, api === 'webgpu' ? 'timestamp-union' : 'elapsed-query')
  assert.equal(data.loop, id === 'D04' ? 'A+B' : 'single')
  if (api === 'webgl2') assert.match(await panel.innerText(), /GPU 쿼리/)
  verify(data)
  await page.screenshot({ path: join(out, id + '.jpg'), quality: 91 })
  console.log(api, id, data.samples.length, 'samples', data.summary.fps.toFixed(1), 'fps')
  return data
}

try {
  await open('D06', false)
  await enabled(false)
  await click('#profile')
  await collect('D06', 12)
  await click('#pause')
  await page.locator('#pause[aria-label="계속하기"]').waitFor()
  // Leave a distinguishable gap in wall time. It must not become a slow frame.
  const pauseMs = 1300
  await page.waitForTimeout(pauseMs)
  const prior = Number(await page.locator('body').getAttribute('data-frames'))
  await click('#pause')
  await page.waitForFunction((n) => Number(document.body.dataset.frames) >= n + 8, prior)
  await collect('D06', 6)
  await click('[data-cost="CPU"]')
  const resumed = await save('D06')
  assert.equal(resumed.summary.passSource, 'CPU')
  assert.ok(resumed.summary.top.length > 0)
  if (await page.locator('[data-cost="GPU"]').isEnabled()) {
    await click('[data-cost="GPU"]')
    assert.equal(await page.locator('[data-cost="GPU"]').getAttribute('aria-pressed'), 'true')
  }
  assert.ok(Math.max(...resumed.samples.map((s) => s.ms)) < pauseMs)
  await page.keyboard.press('g')
  await enabled(false)

  await open('D04', true)
  await collect('D04', 12)
  const split = await save('D04')
  const info = await page.locator('#info').evaluate((el) => JSON.parse(el.textContent))
  assert.equal(info.cameras.length, 2)
  assert.equal(split.view, 'A')
  assert.match(await panel.innerText(), /뷰\s*A/)
  // The pass count may change between readouts when a periodic sky pass runs.
  assert.deepEqual(split.size, info.size)

  await click('#list')
  await click('#catalogue a[aria-label^="D13 "]')
  const walker = page.frameLocator('iframe').locator('canvas[data-mode="walk"]')
  await walker.waitFor()
  await collect('D13', 10)
  await walker.click()
  await page.keyboard.press('g')
  await enabled(false)
  await page.keyboard.press('g')
  await collect('D13', 10)
  const start = await walker.getAttribute('data-position')
  await page.keyboard.down('w')
  try {
    await page.waitForFunction((start) => {
      const current = document.querySelector('iframe').contentDocument.querySelector('canvas')
        .dataset.position
      return current && current !== start
    }, start)
  } finally {
    await page.keyboard.up('w')
  }
  const walk = await save('D13')
  assert.ok(walk.samples.every((s) => s.wait === 0))
  if (process.argv.includes('--all')) {
    for (let n = 1; n <= 20; n++) {
      if ([4, 6, 13].includes(n)) continue
      const id = 'D' + String(n).padStart(2, '0')
      await click('#list')
      await click('#catalogue a[aria-label^="' + id + ' "]')
      await collect(id, 6)
      assert.match(await panel.innerText(), new RegExp(id))
      assert.ok(await page.locator('#profile-save').isEnabled())
      console.log(api, id, 'live')
    }
  }
  assert.deepEqual(errors, [])
} catch (error) {
  await page.screenshot({ path: join(out, 'profile-error.jpg'), timeout: 4000 }).catch(() => {})
  if (errors.length) console.error(errors)
  throw error
} finally {
  await browser.close()
}
