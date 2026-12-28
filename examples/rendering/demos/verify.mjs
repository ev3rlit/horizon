// Run against npm run demo:graphics, or a local server for the production build.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const [api = 'webgpu', ids = '', height = '360'] = process.argv.slice(2)
const wanted = ids
  ? ids.split(',').map(Number)
  : Array.from({ length: 22 }, (_, i) => i + 1).filter((id) => id !== 9)
const out = process.env.DEMO_OUT || 'artifacts/demo-qa/' + api
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({
  ...(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' }),
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
try {
  for (const id of wanted) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
    const code = 'D' + String(id).padStart(2, '0')
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /GPUValidationError|INVALID_OPERATION/.test(m.text()))
        errors.push(m.text().slice(0, 300))
    })
    page.setDefaultTimeout(55000)
    const report = { code, api, chrome: browser.version(), height: Number(height), errors }
    try {
      await page.goto(
        (process.env.DEMO_BASE || 'http://127.0.0.1:5198/rendering/demos/') +
          '?api=' +
          api +
          '&d=' +
          code +
          '&h=' +
          height,
      )
      const stage = page.locator(id === 21 || id === 22 ? '#field' : '#screen')
      async function snapshot(suffix = '') {
        await stage.scrollIntoViewIfNeeded()
        const clip = await stage.boundingBox()
        if (!clip) throw Error('No stage')
        await page.screenshot({ clip, path: join(out, code + suffix + '.jpg'), quality: 91 })
      }
      if (id === 21 || id === 22) {
        await page.waitForFunction((name) => {
          const state = document.body.dataset
          return state.demo === name && Number(state.frames ?? state.frame) > 10
        }, code)
        report.start = await stage.getAttribute('height')
        if (Number(report.start) !== (Number(height) === 2160 ? 2160 : 1080))
          throw Error('Native height mismatch')
        await snapshot()
        await page.keyboard.press('3')
        await page.waitForFunction(() => document.body.dataset.view === '3')
        await snapshot(id === 22 ? '-coast' : '-forest')
      } else if (id === 13) {
        const sub = page.frameLocator('iframe')
        await sub.locator('canvas[data-mode="walk"][data-api="' + api + '"]').waitFor()
        report.start = await sub.locator('canvas').getAttribute('data-position')
        await sub.locator('canvas').click()
        await page.keyboard.down('w')
        await page.waitForTimeout(930)
        await page.keyboard.up('w')
        report.end = await sub.locator('canvas').getAttribute('data-position')
        if (!report.start || report.start === report.end) throw Error('Walk not observed')
        await snapshot('')
      } else {
        const ready = async (n) => {
          await page.waitForFunction(
            (n) => !!document.body.dataset.error || Number(document.body.dataset.frames) >= n,
            n,
          )
          const msg = await page.locator('body').getAttribute('data-error')
          if (msg) throw Error(msg)
        }
        await ready(12)
        const info = () =>
          page.evaluate(() => ({
            frames: Number(document.body.dataset.frames),
            state: document.querySelector('#metrics').innerText,
            detail: JSON.parse(document.querySelector('#info').textContent),
          }))
        report.start = await info()
        report.device = await page.evaluate(async (api) => {
          const canvas = document.querySelector('canvas')
          if (api === 'webgpu') {
            const a = await navigator.gpu.requestAdapter()
            const i = a?.info
            return {
              vendor: i?.vendor,
              architecture: i?.architecture,
              name: i?.description,
              fallback: i?.isFallbackAdapter,
            }
          }
          const gl = canvas.getContext('webgl2')
          const e = gl.getExtension('WEBGL_debug_renderer_info')
          return { name: gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER) }
        }, api)
        if (id === 6) {
          await page.screenshot({ path: join(out, 'gallery.jpg'), quality: 91 })
        }
        await snapshot('')
        const act = page.locator('#controls button')
        await page.locator('#actions').click()
        report.actions = []
        const inputs = {
          1: [0, 1, 1, 3],
          2: [0, 4],
          3: [0, 1, 2, 3],
          4: [3, 2, 1, 0, 4],
          5: [6, 0, 1, 7, 2],
          6: [0, 0, 1, 7, 2],
          7: [1, 2, 0],
          8: [2, 4, 3],
          10: [0, 3],
          11: [2, 1],
          12: [0, 1],
          14: [0, 3, 4],
          15: [0, 1, 2],
          16: [0, 1, 3, 4, 6],
          17: [0, 1, 2],
          18: [0, 1],
        }
        for (const index of inputs[id] ?? [0]) {
          const label = await act.nth(index).getAttribute('aria-label')
          await act.nth(index).click()
          await ready((await info()).frames + (id === 6 ? 11 : 3))
          report.actions.push({ label, ...(await info()) })
          if (id === 6 && report.actions.length === 1) await snapshot('-closed')
        }
        await snapshot('-action')
        const last = report.actions.at(-1)
        if (id === 4) {
          assert.equal(last.detail.retries, 1)
          assert.equal(last.detail.cameras[0], last.detail.cameras[1])
        }
        if (id === 5) assert.match(last.state, /만화풍/)
        if (id === 6) assert.match(report.actions[0].state, /닫힘/)
        if (id === 7) assert.match(last.state, /공간/)
        if (id === 8) assert.match(last.state, /1회/)
        if (id === 16) assert.match(last.state, /후보 여러 개/)
        if (id === 6 || id === 1 || id === 5 || id === 8) {
          await page.locator('#tools').click()
          const download = page.waitForEvent('download')
          await page.locator('#snap').click()
          await (await download).saveAs(join(out, code + '-native.png'))
        }
      }
    } catch (e) {
      errors.push(e.message.slice(0, 420))
      await page.screenshot({ path: join(out, code + '-error.jpg') }).catch(() => {})
    } finally {
      await page.close()
    }
    console.log(code, errors.length ? 'FAIL ' + errors.slice(0, 3).join(',') : 'OK')
    if (errors.length) process.exitCode = 1
    writeFileSync(join(out, code + '.json'), JSON.stringify(report, null, 2) + '\n')
  }
} finally {
  await browser.close()
}
