// node --import tsx examples/rendering/spatial-scan/capture.mjs [api] [out] [url] [quick|full] [1|2]
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { withGpuLock, within } from '../../../packages/rendering/tools/gpu-guard.ts'

const [
  api = 'webgpu',
  out = 'artifacts/spatial-scan-check',
  base = 'http://127.0.0.1:5191/',
  mode = 'full',
  only,
] = process.argv.slice(2)
const url = new URL(base)
assert(['127.0.0.1', 'localhost'].includes(url.hostname), 'Use the local example or editor')
assert(['webgpu', 'webgl2'].includes(api) && ['quick', 'full'].includes(mode))
assert(!only || ['1', '2'].includes(only))
for (const [key, value] of Object.entries({ api, still: '1', clean: '1' }))
  url.searchParams.set(key, value)
const film = url.searchParams.get('quality') === 'film'
const samples = film ? Number(url.searchParams.get('samples') ?? 32) : 1
const scale = Number(process.env.FUI_SCALE || 1)
assert(Number.isSafeInteger(samples) && samples >= 1 && samples <= 128)
assert(scale >= 1 && scale <= (film ? 2 : 1))
const size = (w, h) => ({ width: Math.round(w * scale), height: Math.round(h * scale) })
const sizes = {
  1: size(1280, 1920),
  2: url.searchParams.get('detail') === '1' ? size(1400, 1960) : size(2582, 1080),
}
const phase = Number(process.env.FUI_PHASE || 0.64)
assert(phase >= 0 && phase <= 1 && (phase === 0.64 || mode === 'quick'))
url.searchParams.set('phase', String(phase))
const software = process.env.FUI_SOFTWARE === '1'
mkdirSync(out, { recursive: true })

// Count actual RGB differences. Neither a change of DOM state nor re-encoding a frame is enough.
function difference(a, b) {
  assert.equal(a.length, b.length)
  let count = 0
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 12)
      count++
  }
  return count
}

async function shot(browser, view) {
  const page = await browser.newPage({ viewport: sizes[view] })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 1300))
  })
  const canvas = page.locator('canvas[data-frame]')
  const frame = () => canvas.getAttribute('data-frame')
  async function check() {
    assert.deepEqual([...errors, ...(await page.getByRole('alert').allTextContents())], [])
  }
  async function wait(expected = {}, before = null) {
    await page.waitForFunction(
      ({ expected, before, samples }) => {
        if (document.querySelector('[role="alert"]')) return true
        const data = document.querySelector('canvas[data-frame]')?.dataset
        return (
          data &&
          Number(data.samples) ===
            (expected.playing === 'true' || expected.quality === 'live' ? 1 : samples) &&
          data.frame !== before &&
          Object.entries(expected).every(([k, v]) =>
            typeof v === 'number' ? Math.abs(Number(data[k]) - v) < 0.0001 : data[k] === v,
          )
        )
      },
      { expected, before, samples },
      { timeout: 90000 },
    )
    await check()
  }
  async function change(action, expected = {}) {
    const before = await frame()
    await action()
    await wait(expected, before)
  }
  const key = (k, expected) => change(() => page.keyboard.press(k), expected)
  async function pixels(suffix = '') {
    const path = suffix ? resolve(out, api + '-' + view + suffix + '.png') : undefined
    const bytes = await page.screenshot({ path })
    const image = PNG.sync.read(bytes)
    assert.equal(image.width, sizes[view].width)
    assert.equal(image.height, sizes[view].height)
    return image.data
  }
  try {
    url.searchParams.set('view', view)
    await page.goto(url.href)
    const initial = {
      view,
      api,
      phase,
      gain: 1,
      density: 1,
      sunSide: 1,
      quality: film ? 'film' : 'live',
    }
    await wait(initial)
    const adapter = await canvas.evaluate(async (el, api) => {
      if (api === 'webgpu') return (await navigator.gpu.requestAdapter())?.info?.architecture
      const gl = el.getContext('webgl2')
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
    }, api)
    console.log({ view, api, adapter, chrome: browser.version(), samples, phase, size: sizes[view] })
    const hero = PNG.sync.read(await page.screenshot({ path: resolve(out, api + '-' + view + '.png') }))
    assert.equal(hero.width, sizes[view].width)
    assert.equal(hero.height, sizes[view].height)
    assert(new Set(hero.data).size > 64, 'Missing scene detail')
    if (film && view === '2' && url.searchParams.get('detail') === '1') {
      await key('l', { ...initial, sunSide: -1 })
      const reflected = await pixels('-sun')
      const restored = mode === 'full' || process.env.FUI_RESTORE === '1'
      if (restored) {
        await key('l', initial)
        assert.equal(difference(hero.data, await pixels()), 0, 'Light change did not reset the exposure')
      }
      const affected = difference(hero.data, reflected)
      console.log({ affected, restored })
      assert(affected > 100, 'Relighting had no visible effect')
    }
    if (mode === 'quick') return

    // Keep interaction and restoration captures on the original grid, including detail views.
    const reference = await pixels()
    if (film) {
      await key('f', { ...initial, quality: 'live' })
      assert(difference(reference, await pixels()) > 100, 'Quality selection had no visible effect')
      await key('f', initial)
      assert.equal(
        difference(reference, await pixels()),
        0,
        'Switching quality carried over old samples',
      )
    }
    await key('ArrowLeft', { phase: 0.59 })
    const step = difference(reference, await pixels('-step'))
    assert(step > 100, 'Scan did not move')
    await key('ArrowRight', { phase: 0.64 })
    assert.equal(difference(reference, await pixels()), 0, 'Reversing the step should restore the scan')
    await key('g', { gain: 0 })
    const gain = difference(reference, await pixels('-off'))
    assert(gain > 100, 'Disabling the signal had no visual effect')
    await key('r', initial)
    assert.equal(difference(reference, await pixels()), 0, 'R did not restore the original signal')
    console.log({ view, step, gain })

    await page.keyboard.press('h')
    await page.keyboard.press('e')
    const slider = page.getByRole('slider', { name: /선 밀도/ })
    await slider.focus()
    await key('ArrowRight')
    assert(Number(await canvas.getAttribute('data-density')) > 1)
    await page.keyboard.press('Escape')
    await key('r', initial)
    await page.mouse.move(240, 200)
    await page.mouse.down()
    await change(() => page.mouse.move(300, 225))
    await page.mouse.up()
    await change(() => page.mouse.wheel(0, -110))
    await key('Space', { playing: 'true' })
    await page.waitForFunction(
      () => Number(document.querySelector('canvas[data-frame]').dataset.phase) !== 0.64,
    )
    await page.keyboard.press('Space')
    if (!only && view === '2') {
      await page.keyboard.press('1')
      await wait({ view: '1', api })
      await page.keyboard.press('2')
      await wait({ view: '2', api })
    }
    await check()
  } finally {
    await page.close()
  }
}

async function capture() {
  const browser = await chromium.launch({
    channel: 'chrome',
    chromiumSandbox: true,
    args: software
      ? [
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
          ...(api === 'webgpu' ? ['--use-webgpu-adapter=swiftshader', '--enable-unsafe-webgpu'] : []),
        ]
      : [],
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  })
  try {
    for (const view of only ? [only] : Object.keys(sizes))
      await within('scan-' + api + '-' + view, 90000, () => shot(browser, view))
    console.log(mode + ' OK')
  } finally {
    await browser.close()
  }
}
await withGpuLock(capture)
