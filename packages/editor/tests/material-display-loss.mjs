// Diagnostic for loss of the display itself, separate from the baking worker.
// Local production build, disposable test browser, no renderer or canvas substitution.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { run, settle } from './launch.mjs'
import { button, download } from './actions.mjs'
const api = process.env.GL ? 'WebGL 2' : 'WebGPU'
assert.equal(process.env.PRODUCTION, '1')
const hash = (graph) => createHash('sha256').update(JSON.stringify(graph)).digest('hex')
function difference(a, b) {
  assert.equal(a.width, b.width)
  assert.equal(a.height, b.height)
  let changed = 0,
    total = 0
  const r = Math.min(a.width, a.height) * 0.28
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) {
      if ((x - a.width / 2) ** 2 + (y - a.height / 2) ** 2 > r * r) continue
      const p = 4 * (y * a.width + x)
      if ([0, 1, 2].some((k) => Math.abs(a.data[p + k] - b.data[p + k]) > 4)) changed++
      total++
    }
  return changed / total
}
await withGpuLock(() =>
  run(async ({ open, dir, errors, save }) => {
    const page = await open(1440, 900, '&project=open')
    // Record the actual device bound to the target canvas. This does not touch
    // the dedicated worker, nor can it reach the user's open editor.
    await page.addInitScript(() => {
      const devices = new Set()
      let driver
      if (globalThis.GPUCanvasContext) {
        const bind = GPUCanvasContext.prototype.configure
        GPUCanvasContext.prototype.configure = function (options) {
          const value = bind.call(this, options)
          if (this.canvas instanceof HTMLCanvasElement && this.canvas.closest('.ms-stage')) {
            devices.add(options.device)
            driver = options.device
          }
          return value
        }
      }
      globalThis.observedDevices = () => devices.size
      globalThis.loseDisplay = async (api) => {
        if (api === 'WebGPU') {
          if (!driver) throw Error('No display device')
          driver.destroy()
          return (await driver.lost).reason
        }
        const canvas = document.querySelector('.ms-stage canvas')
        const gl = canvas.getContext('webgl2')
        const ext = gl.getExtension('WEBGL_lose_context')
        if (!ext) throw Error('No loss extension')
        const event = (name) =>
          new Promise((resolve) => canvas.addEventListener(name, () => resolve(name), { once: true }))
        const lost = event('webglcontextlost')
        ext.loseContext()
        await lost
        // Chrome enables restoration only after the loss event has fully
        // unwound. Its promise can resume within the same event dispatch.
        await new Promise((resolve) => setTimeout(resolve, 100))
        if (!gl.isContextLost()) throw Error('No lost display context')
        const restored = event('webglcontextrestored')
        ext.restoreContext()
        return Promise.race([restored, new Promise((ok) => setTimeout(() => ok('lost'), 8000))])
      }
    })
    const target = new URL(page.url())
    target.searchParams.delete('project')
    target.searchParams.set('sample', 'material-sphere')
    target.searchParams.set('material', 'concrete_wall_009')
    await page.goto(target.href)
    const canvas = page.locator('.ms-stage canvas')
    const change = async (name, value) => {
      await page.getByRole('slider', { name, exact: true }).evaluate((el, v) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v))
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }, value)
      await settle(page)
    }
    const ready = async (previous = null) => {
      await page.waitForFunction(
        (before) => {
          const d = document.querySelector('.ms-stage canvas')?.dataset
          return (
            d?.drawnSize === '2048' &&
            d.presented &&
            d.presented !== before &&
            !document.querySelector('.ms-spin')
          )
        },
        previous,
        { timeout: 75000 },
      )
      await settle(page)
    }
    const image = async (name) =>
      PNG.sync.read(await canvas.screenshot({ path: join(dir, name + '.png') }))
    const exportEdit = async (label) =>
      hash(await download(page, dir, button(page, '그래프 저장'), label + '.material.json'))
    await ready()
    assert.equal(await canvas.getAttribute('data-api'), api)
    const current = await canvas.getAttribute('data-presented')
    const slider = page.getByRole('slider', { name: '거칠기', exact: true })
    const edit = Number(await slider.inputValue()) === 0.72 ? 0.41 : 0.72
    await change('거칠기', edit)
    await ready(current)
    const before = await exportEdit('before')
    await button(page, '조명').click()
    const reference = await image('reference')
    await change('방위각', 72)
    const light = await image('reference-light')
    const calibration = difference(reference, light)
    assert.ok(calibration > 0.15)
    await button(page, '조명 초기화').click()
    await settle(page)
    assert.ok(difference(reference, await image('reference-again')) < 0.001)
    assert.equal(errors.length, 0)
    const beforeDevices = await page.evaluate(() => globalThis.observedDevices())
    const loss = await page.evaluate((api) => globalThis.loseDisplay(api), api)
    if (api === 'WebGPU') assert.equal(loss, 'destroyed')
    else assert.equal(loss, 'webglcontextrestored', 'No completed restore event')
    // Bound the observation interval for a newly-created device. Dataset counters
    // alone do not demonstrate that any pixels were submitted after loss.
    await page.waitForTimeout(5000)
    await change('방위각', 72)
    const nextLight = await image('next-light')
    await button(page, '조명 초기화').click()
    await settle(page)
    const next = await image('next')
    const after = await exportEdit('after')
    const post = difference(nextLight, next)
    const refError = difference(next, reference)
    const lightError = difference(nextLight, light)
    const afterDevices = await page.evaluate(() => globalThis.observedDevices())
    const summary = {
      api,
      backend: await canvas.getAttribute('data-bake'),
      loss,
      beforeDevices,
      afterDevices,
      checkAfterMs: 5000,
      before,
      after,
      calibration,
      post,
      refError,
      lightError,
      graphPreserved: before === after,
      recovered: post > 0.15 && refError < 0.001 && lightError < 0.001,
      consoleErrors: errors.length,
    }
    await save('display-loss', summary)
    assert.equal(summary.graphPreserved, true)
    // Measure the existing editor handoff separately. It never counts toward
    // transparent recovery of the original display.
    const expected = JSON.parse(await readFile(join(dir, 'after.material.json'), 'utf8'))
    await button(page, '캔버스에서 열기').click()
    const preview = page.locator('[data-material="preview"]')
    const newCanvas = preview.locator('canvas[data-rendered]')
    await newCanvas.waitFor({ timeout: 45000 })
    await settle(page)
    const view = PNG.sync.read(await newCanvas.screenshot({ path: join(dir, 'canvas.png') }))
    const levels = new Set()
    for (let i = 0; i < view.data.length; i += 4) levels.add(view.data[i + 1])
    const copied = await download(page, dir, page.getByLabel('그래프 사본 저장'), 'from-graph.json')
    assert.deepEqual(copied.catalog, expected.catalog)
    assert.deepEqual(copied.source.program.compose, expected.source.program.compose)
    const handoff = {
      samples: levels.size,
      source: hash(copied.source.program.compose),
      catalog: hash(copied.catalog),
    }
    assert.ok(handoff.samples > 24)
    await save('display-loss', { ...summary, handoff })
    console.log(JSON.stringify({ ...summary, handoff }))
    assert.equal(summary.recovered, true, 'The display no longer responds with the calibrated pixels')
  }),
)
