import assert from 'node:assert/strict'
import { resolve, sep } from 'node:path'
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

export const output = resolve(process.env.WILDERNESS_RESULTS ?? 'artifacts/wilderness')
mkdirSync(output, { recursive: true })
export const startBrowser = () =>
  chromium.launch({
    channel: 'chrome',
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  })

// No dev server, hot reload or third-party page can influence the capture.
export async function renderPage(browser, api, height, extra = '', path = 'meadow/?view=1') {
  const editor = path === 'editor'
  const root = resolve(
    editor ? 'packages/editor/dist' : (process.env.WILDERNESS_BUILD ?? 'artifacts/demos'),
  )
  const width = (height * 16) / 9
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  page.setDefaultTimeout(60000)
  const faults = []
  page.on('pageerror', (e) => faults.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|INVALID_OPERATION|GL_INVALID/.test(m.text()))
      faults.push(m.text().slice(0, 440))
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    const file = resolve(root, '.' + url.pathname + (url.pathname.endsWith('/') ? 'index.html' : ''))
    if (url.origin !== 'http://localhost' || !file.startsWith(root + sep)) return route.abort()
    return route.fulfill({ path: file }).catch(() => route.abort())
  })
  await page.addInitScript(() => {
    const frames = (window.framesForTest = [])
    document.addEventListener('everlight:meadow-frame', (e) => frames.push(e.detail))
  })
  const url = 'http://localhost/rendering/' + path + '&api=' + api + '&h=' + height + '&record=1' + extra
  const start = Date.now()
  if (editor) {
    await page.goto('http://localhost/?project=open')
    await page.getByRole('link', { name: 'VAST WILDERNESS' }).click()
    await page.waitForFunction(() => document.body.dataset.error || +document.body.dataset.frames >= 2)
    assert.ok(page.url().includes('sample=wilderness'))
    await page.goto(
      'http://localhost/?sample=wilderness&api=' + api + '&h=' + height + '&record=1' + extra,
    )
  } else await page.goto(url, { waitUntil: 'commit' })
  await page.waitForFunction(() => document.body?.dataset.error || window.framesForTest?.length >= 2)
  assert.equal(await page.locator('body').getAttribute('data-error'), null)
  const startup = Date.now() - start
  const hardware = await page.evaluate(async (api) => {
    const canvas = document.getElementById('field')
    let renderer
    if (api === 'webgl2') {
      const gl = canvas.getContext('webgl2')
      const info = gl.getExtension('WEBGL_debug_renderer_info')
      renderer = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
    } else {
      const a = await navigator.gpu.requestAdapter()
      const { vendor, architecture, device, description, isFallbackAdapter } = a.info
      renderer = { vendor, architecture, device, description, isFallbackAdapter }
    }
    return {
      renderer,
      bundle: document.querySelector('script[type="module"][src]').src.split('/').at(-1),
      size: [canvas.width, canvas.height],
      trees: +document.body.dataset.trees,
      reach: +document.body.dataset.reach,
      api: document.querySelector('#api').value,
    }
  }, api)
  assert.equal(hardware.api, api)
  assert.deepEqual(hardware.size, [width, height])
  assert.ok(
    !hardware.renderer.isFallbackAdapter &&
      !/swiftshader|llvmpipe/i.test(JSON.stringify(hardware.renderer)),
  )
  assert.ok(hardware.trees > 100000)
  const check = async () => {
    assert.equal(await page.locator('body').getAttribute('data-error'), null)
    assert.deepEqual(faults, [])
  }
  async function advance(n) {
    const start = await page.evaluate(() => +document.body.dataset.frames)
    await page.waitForFunction((end) => +document.body.dataset.frames >= end, start + n)
  }
  return { page, hardware, startup, check, advance }
}

// Archived 03 bundles have eight cameras. 04 adds the close leaf view.
// Read the actual HUD so a comparison cannot label a reset meadow as #9.
export async function shotIds(page) {
  const count = await page.locator('#shots button').count()
  assert.ok(count === 8 || count === 9, 'Unexpected D21 camera count: ' + count)
  return Array.from({ length: count }, (_, i) => i + 1)
}
