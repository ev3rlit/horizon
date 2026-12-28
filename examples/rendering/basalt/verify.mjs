// Check production bundles in isolation. No requests leave the local build directories.
// node examples/rendering/basalt/verify.mjs [webgpu|webgl2|editor] [1080|2160]
import assert from 'node:assert/strict'
import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'

const [mode = 'all', size] = process.argv.slice(2)
const output = resolve(process.env.BASALT_OUT ?? 'artifacts/basalt')
mkdirSync(output, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})

function difference(a, b) {
  const before = PNG.sync.read(a)
  const after = PNG.sync.read(b)
  assert.equal(before.width, after.width)
  assert.equal(before.height, after.height)
  let sum = 0,
    changed = 0
  for (let i = 0; i < before.data.length; i += 4) {
    let peak = 0
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(before.data[i + c] - after.data[i + c])
      peak = Math.max(peak, d)
      sum += d
    }
    if (peak > 3) changed++
  }
  const count = before.width * before.height
  return { changed, fraction: changed / count, mae: sum / (count * 3) }
}

async function run(api, height, editor = false) {
  const key = editor ? 'editor' : api + '-' + height
  const base = resolve(
    editor
      ? (process.env.BASALT_EDITOR ?? 'packages/editor/dist')
      : (process.env.BASALT_BUILD ?? 'artifacts/demos'),
  )
  const page = await browser.newPage({
    viewport: { width: (height * 16) / 9, height },
    deviceScaleFactor: 1,
  })
  const errors = []
  const report = { api, height, chrome: browser.version(), errors }
  page.setDefaultTimeout(60000)
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 800)))
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|INVALID_OPERATION|GL_INVALID/.test(m.text()))
      errors.push(m.text().slice(0, 500))
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    const file = resolve(
      base,
      '.' + decodeURIComponent(url.pathname) + (url.pathname.endsWith('/') ? 'index.html' : ''),
    )
    if (url.origin !== 'http://localhost' || !file.startsWith(base + sep)) return route.abort()
    return route.fulfill({ path: file }).catch(() => route.abort())
  })
  const state = () => page.locator('#field').evaluate((c) => ({ ...c.dataset }))
  const wait = (expected) => page.waitForFunction(expected)
  const snapshot = (suffix) => page.screenshot({ path: resolve(output, key + '-' + suffix + '.png') })
  const settle = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          let left = 6
          function tick() {
            if (--left) requestAnimationFrame(tick)
            else resolve()
          }
          requestAnimationFrame(tick)
        }),
    )
  try {
    if (editor) {
      await page.goto('http://localhost/?project=open')
      await page.getByRole('link', { name: 'BASALT REACH' }).click()
    } else {
      await page.goto(
        'http://localhost/rendering/demos/?d=D22&h=' +
          height +
          '&api=' +
          api +
          '&view=1&time=1.875&paused=1',
      )
    }
    await wait(
      () =>
        document.body?.dataset.error ||
        !!document.querySelector('.project-open .error') ||
        document.querySelector('#field')?.dataset.ready === '1',
    )
    assert.deepEqual(errors, [])
    assert.deepEqual(await page.locator('.project-open .error').allTextContents(), [])
    assert.equal(await page.locator('body').getAttribute('data-error'), null)
    const first = await state()
    report.initial = first
    assert.equal(first.api, api)
    assert.equal(first.size, (height * 16) / 9 + 'x' + height)
    assert.equal(+first.view, 1)
    assert.ok(+first.rocks >= 200000 && +first.plumes >= 500000)
    report.hardware = await page.locator('#field').evaluate(async (c) => {
      const size = [c.width, c.height]
      if (c.dataset.api === 'webgpu') {
        const a = await navigator.gpu.requestAdapter()
        return {
          size,
          renderer: [a.info.vendor, a.info.architecture, a.info.description].join(' '),
          fallback: a.info.isFallbackAdapter,
        }
      }
      const gl = c.getContext('webgl2')
      const info = gl.getExtension('WEBGL_debug_renderer_info')
      return { size, renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) }
    })
    assert.deepEqual(report.hardware.size, [(height * 16) / 9, height])
    assert.ok(!report.hardware.fallback && !/swiftshader|llvmpipe/i.test(report.hardware.renderer))
    if (editor) {
      if (first.paused === '0') await page.keyboard.press('Space')
      await wait(() => document.querySelector('#field').dataset.paused === '1')
      const inspector = page.locator('#basalt-inspector')
      await inspector.locator(':scope > details > summary').click()
      assert.match(await inspector.locator('pre').innerText(), /plumeHeight/)
      await snapshot('declaration')
      await page.addStyleTag({
        content: '#basalt-inspector, .basalt-hud {opacity:0!important;transition:none!important}',
      })
      const change = async (value) => {
        if (value === 1) await inspector.getByRole('button', { name: '원복' }).click()
        else
          await inspector.locator('input').evaluate((input, n) => {
            input.value = String(n)
            input.dispatchEvent(new Event('input', { bubbles: true }))
          }, value)
        await page.waitForFunction(
          (n) => Number(document.querySelector('#field').dataset.heightScale) === n,
          value,
        )
        await settle()
      }
      await settle()
      const before = await snapshot('before')
      await change(0.65)
      report.reduced = difference(before, await snapshot('reduced'))
      await change(1)
      report.restored = difference(before, await snapshot('restored'))
      assert.ok(report.reduced.fraction > 0.001)
      assert.ok(report.restored.mae < 0.1)
      await page.locator('#field').focus()
      await page.keyboard.press('2')
      await wait(() => document.querySelector('#field').dataset.view === '2')
      await settle()
      const close = await snapshot('close')
      await change(1.4)
      report.raised = difference(close, await snapshot('raised'))
      await change(1)
      report.closeRestored = difference(close, await snapshot('close-restored'))
      assert.ok(report.raised.fraction > 0.001)
      assert.ok(report.closeRestored.mae < 0.1)
    } else {
      assert.equal(new URL(page.url()).pathname, '/rendering/basalt/')
      assert.equal(first.paused, '1')
      await page.getByRole('button', { name: '그래픽 데모' }).click()
      const links = page.locator('.catalogue a')
      assert.equal(await links.count(), 21)
      assert.equal(
        await links.locator('img').evaluateAll((images) =>
          Promise.all(
            images.map(async (img) => {
              await img.decode()
              return img.naturalWidth > 0
            }),
          ).then((states) => states.every(Boolean)),
        ),
        true,
      )
      await page.locator('.catalogue a[aria-current="page"]').click()
      await page.locator('#field').focus()
      // Isolate the rendered world for fixed-clock checks.
      const hide = await page.addStyleTag({
        content: '#basalt *:not(canvas):not(:has(canvas)){visibility:hidden!important}',
      })
      await settle()
      const before = await snapshot('1')
      assert.ok(new Set(PNG.sync.read(before).data).size > 70)
      await page.keyboard.press('b')
      await wait(() => document.querySelector('#field').dataset.wind === '0')
      await settle()
      report.still = difference(before, await snapshot('still'))
      await page.keyboard.press('b')
      await wait(() => document.querySelector('#field').dataset.wind === '1')
      await settle()
      report.restored = difference(before, await page.screenshot())
      assert.ok(report.still.fraction > 0.001)
      assert.ok(report.restored.mae < 0.1)
      for (const view of [2, 3, 4, 1]) {
        await page.keyboard.press(String(view))
        await page.waitForFunction((n) => +document.querySelector('#field').dataset.view === n, view)
        await settle()
        if (view !== 1) await snapshot(String(view))
      }
      await hide.evaluate((e) => e.remove())
      await page.keyboard.press('Space')
      await wait(() => document.querySelector('#field').dataset.paused === '0')
      await page.keyboard.press('p')
      await wait(() => document.querySelector('#field').dataset.profile === '1')
      const start = await state()
      await page.keyboard.down('w')
      await page.waitForFunction(
        (n) => +document.querySelector('#field').dataset.frames > n + 10,
        +start.frames,
      )
      await page.keyboard.up('w')
      const end = await state()
      assert.notDeepEqual([end.x, end.z], [start.x, start.z])
      await page.mouse.move(630, 400)
      await page.mouse.down()
      await page.mouse.move(820, 340, { steps: 6 })
      await page.mouse.up()
      await settle()
      assert.notEqual((await state()).yaw, end.yaw)
      await page.keyboard.press('3')
      await wait(() => +document.querySelector('#field').dataset.view === 3)
      await snapshot('profile')
      // Same opening camera for timing. Watch submitted frames, not browser repaints.
      await page.keyboard.press('1')
      await wait(() => +document.querySelector('#field').dataset.view === 1)
      const warm = +(await state()).frames
      await page.waitForFunction((n) => +document.querySelector('#field').dataset.frames >= n + 60, warm)
      const measure = async (count) => {
        const intervals = await page.locator('#field').evaluate(
          (c, count) =>
            new Promise((resolve, reject) => {
              const values = []
              let last
              const timeout = setTimeout(() => {
                obs.disconnect()
                reject(Error('Missing submissions'))
              }, 45000)
              const obs = new MutationObserver(() => {
                const now = performance.now()
                if (last !== undefined) values.push(now - last)
                last = now
                if (values.length >= count) {
                  clearTimeout(timeout)
                  obs.disconnect()
                  resolve(values)
                }
              })
              obs.observe(c, { attributes: true, attributeFilter: ['data-frames'] })
            }),
          count,
        )
        const sorted = intervals.toSorted((a, b) => a - b)
        return {
          fps: (1000 * intervals.length) / intervals.reduce((a, b) => a + b, 0),
          p95: sorted[Math.ceil(0.95 * sorted.length) - 1],
          intervals,
        }
      }
      report.timing = await measure(180)
      report.profile = await state()
      await page.keyboard.press('4')
      await wait(() => +document.querySelector('#field').dataset.view === 4)
      // At 60 Hz, twelve seconds include the pass between the rocks and the crest.
      report.walkStart = await state()
      report.walk = await measure(720)
      report.walkEnd = await state()
      assert.notEqual(report.walkEnd.z, report.walkStart.z)
      assert.ok(+report.walkEnd.time > 10)
    }
    assert.deepEqual(errors, [])
    console.log(
      key,
      'OK',
      report.hardware.renderer,
      report.timing?.fps,
      report.timing?.p95,
      report.restored,
    )
  } catch (e) {
    console.error(key, errors)
    await snapshot('failure').catch(() => {})
    throw e
  } finally {
    writeFileSync(resolve(output, key + '.json'), JSON.stringify(report, null, 2) + '\n')
    await page.close()
  }
}

try {
  if (mode === 'all' || mode === 'editor') await run('webgpu', 1080, true)
  for (const api of ['webgpu', 'webgl2'])
    if (mode === 'all' || mode === api)
      for (const height of [1080, 2160]) if (!size || +size === height) await run(api, height)
} finally {
  await browser.close()
}
