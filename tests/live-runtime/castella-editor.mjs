import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { withWorkspace } from './model-browser.mjs'

const api = process.argv[2] ?? 'webgpu'
await withWorkspace(
  'editor-game',
  api,
  async ({ page, url, shown, source, read, dir }) => {
    await page.goto(url + '&motion=grow&time=11.9')
    await shown(0)
    const pane = page.locator('[data-live-owner="castella"]')
    await pane.locator('select').selectOption('throat_coat')
    const why = await pane.locator('[data-presentation]').innerText()
    assert.match(why, /barrel_coat.*head_honey.*proportions.*formula.*values.widthPct/)
    const field = pane.locator('[data-field="widthPct"]')
    const stage = page.locator('.live-stage canvas')
    await page.evaluate(() => {
      window.now = 11900
    })
    await page.waitForFunction(
      () => document.querySelector('.live-stage canvas')?.dataset.seconds === '11.9',
    )
    const point = () => stage.getAttribute('data-throat')
    const before = await point()
    await pane.locator('select').blur()
    await page.keyboard.press('Space')
    await page.evaluate(() => {
      window.now = 12200
    })
    await page.waitForFunction(
      () => document.querySelector('.live-stage canvas')?.dataset.seconds === '12.2',
    )
    await page.evaluate(() => {
      window.now = 11900
    })
    await page.waitForFunction(
      () => document.querySelector('.live-stage canvas')?.dataset.seconds === '11.9',
    )
    await page.keyboard.press('Space')
    assert.ok(before)
    await field.fill('100')
    await field.press('Enter')
    await shown(1, 'width-100')
    await pane.getByLabel('삼각형 번호').fill('200')
    await pane.getByRole('button', { name: '원본 점 확인' }).click()
    const origin = await pane.locator('[data-vertex]').innerText()
    assert.match(origin, /barrel_coat/)
    assert.match(origin, /head_honey/)
    const weights = [...origin.matchAll(/([0-9.]+)%/g)].map((m) => Number(m[1]))
    assert.ok(Math.abs(weights.reduce((a, b) => a + b, 0) - 100) < 0.04)
    await page.screenshot({ path: dir + '/corner.png' })
    const after = await point()
    assert.ok(after)
    assert.notEqual(after, before)
    assert.equal((await read()).values.widthPct, 100)
    // The standalone viewer opens the actual saved files in a fresh renderer.
    const { entry, files } = await source()
    const standalone = await page.evaluate(
      async ({ path, api, entry, files }) => {
        const { film } = await import(path)
        const canvas = document.createElement('canvas')
        canvas.width = 640
        canvas.height = 480
        const scene = await film(canvas, [640, 480], false, { entry, files }, api)
        try {
          await scene.expose(11.9, 2)
          return scene.point('throat_coat', 0)
        } finally {
          scene.close()
        }
      },
      { path: '/@fs/' + resolve('examples/procedural-modeling/castella/film.ts'), api, entry, files },
    )
    assert.deepEqual(standalone, JSON.parse(after))
    await pane.getByRole('button', { name: '편집 취소' }).click()
    await shown(2, 'width-restored')
    assert.equal(await point(), before)
    assert.equal(await field.inputValue(), '76')
    console.log(api, why, 'points', before, after, standalone, dir)
  },
  {
    host: { model: 'castella', assembled: true },
    dir: 'artifacts/giraffe-growth/editor-' + api,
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
