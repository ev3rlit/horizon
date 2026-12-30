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
      }, ms)
      await page.waitForFunction((ms) => {
        const canvas = document.querySelector('.live-stage canvas')
        if (canvas?.dataset.fault) throw Error(canvas.dataset.fault)
        return Number(canvas?.dataset.seconds) === ms / 1000 && Number(canvas?.dataset.samples) >= 12
      }, ms)
      const displayed = await page.locator('.live-stage canvas').evaluate((c) => ({ ...c.dataset }))
      assert.equal(displayed.digest, (await read()).digest)
      console.log(
        'exposure',
        name,
        displayed.surfaceRevision,
        displayed.samples,
        displayed.digest,
        displayed.throat,
      )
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
    let revision = 2
    for (const ms of [5600, 11900]) {
      const point = () => page.locator('.live-stage canvas').getAttribute('data-throat')
      const cam = await at(ms, ms + '-76')
      const before = await point()
      assert.ok(before)
      let wide
      for (const [edit, expected] of [
        [{ values: { widthPct: 100 } }, 100],
        [{ history: 'undo' }, 76],
        [{ history: 'redo' }, 100],
        [{ history: 'undo' }, 76],
      ]) {
        await apply(edit)
        await shown(++revision)
        assert.equal(await at(ms, ms + '-' + revision + '-' + expected), cam)
        const actual = await point()
        assert.ok(actual)
        if (expected === 100) {
          assert.notEqual(actual, before)
          wide ??= actual
          assert.equal(actual, wide)
        } else assert.equal(actual, before)
        assert.equal((await read()).values.widthPct, expected)
      }
      assert.equal((await read()).digest, digest)
    }
    await page.goto(url + '&motion=grow&shot=face')
    await shown(revision)
    for (const ms of [5600, 11900]) {
      const cam = await at(ms, 'face-' + ms)
      const point = () => page.locator('.live-stage canvas').getAttribute('data-throat')
      const before = await point()
      await apply({ values: { widthPct: 100 } })
      await shown(++revision)
      assert.equal(await at(ms, 'face-wide-' + ms), cam)
      assert.notEqual(await point(), before)
      await apply({ history: 'undo' })
      await shown(++revision)
      assert.equal(await at(ms, 'face-restored-' + ms), cam)
      assert.equal(await point(), before)
    }
  },
  {
    host: { model: 'castella', assembled: true },
    dir: 'artifacts/giraffe-growth/live-' + api,
    async prepare(page) {
      await page.addInitScript(() => {
        window.now = 0
        Object.defineProperty(document.timeline, 'currentTime', {
          configurable: true,
          get() {
            return window.now
          },
        })
      })
    },
  },
)
