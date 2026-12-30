import assert from 'node:assert/strict'
import { withWorkspace } from './model-browser.mjs'

const api = process.argv[2] ?? 'webgpu'
await withWorkspace(
  'canvas',
  api,
  async ({ page, url, shown, read, apply, dir }) => {
    await page.setViewportSize({ width: 1280, height: 960 })
    await page.goto(url + '&motion=grow')
    await shown(0, 'start')
    const { digest } = await read()
    const at = async (ms, name) => {
      await page.evaluate((ms) => {
        window.now = ms
        window.visits = 0
      }, ms)
      await page.waitForFunction(() => {
        const canvas = document.querySelector('.live-stage canvas')
        if (canvas?.dataset.fault) throw Error(canvas.dataset.fault)
        return window.visits >= 3
      })
      await page.screenshot({ path: dir + '/' + name + '.png' })
      return page.locator('.live-stage canvas').getAttribute('data-pose')
    }
    const calf = await at(0, 'calf')
    const young = await at(5400, 'young')
    const adult = await at(11960, 'adult')
    assert.equal(new Set([calf, young, adult]).size, 3)
    assert.equal((await read()).digest, digest)
    await apply({ values: { neckLength: 665 } })
    await shown(1, 'tall')
    assert.notEqual(await at(11960, 'edited'), adult)
    await apply({ history: 'undo' })
    await shown(2, 'restored')
    assert.equal(await at(11960, 'adult-restored'), adult)
    assert.equal((await read()).digest, digest)
    assert.equal(await at(0, 'replay'), calf)
  },
  {
    host: { model: 'castella', assembled: true },
    dir: 'artifacts/giraffe-growth/live-' + api,
    async prepare(page) {
      await page.addInitScript(() => {
        window.now = 0
        window.visits = 0
        Object.defineProperty(document.timeline, 'currentTime', {
          configurable: true,
          get() {
            window.visits++
            return window.now
          },
        })
      })
    },
  },
)
