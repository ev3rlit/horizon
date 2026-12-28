// Pixel ownership is measured on an unjittered, paused frame. No averaged
// colours, HUD, JPEG compression or inferred instance area enter the counts.
import { strict as assert } from 'node:assert'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect, layers, sum, tags } from './read-layers.mjs'
import { renderPage, startBrowser, shotIds, output } from './test-browser.mjs'

const [singleApi, singleHeight] = process.argv.slice(2)
const reports = []
const browser = await startBrowser()
try {
  for (const api of singleApi ? [singleApi] : ['webgpu', 'webgl2']) {
    for (const height of singleHeight ? [+singleHeight] : [1080, 2160]) {
      const { page, hardware, check } = await renderPage(
        browser,
        api,
        height,
        '&time=1.875&paused=1&layers=1',
      )
      await page.addStyleTag({ content: '.hud,#stick{display:none!important}' })
      const views = []
      for (const id of await shotIds(page)) {
        const before = await page.evaluate(() => +document.body.dataset.frames)
        await page.keyboard.press(String(id))
        await page.waitForFunction(
          ({ id, before }) => {
            const s = document.body.dataset
            return s.error || (+s.view === id && +s.frames > before && s.settled === '1')
          },
          { id, before },
        )
        await check()
        const raw = await page.screenshot({
          path: join(output, 'layers-' + api + '-' + height + '-' + id + '.png'),
        })
        const { pixels, lower } = inspect(raw, hardware.size)
        if ([1, 2, 3, 4, 7, 8].includes(id)) {
          const undergrowth =
            lower.detail +
            lower.blades +
            lower.ears +
            lower.tufts +
            lower.forbs +
            lower.bank +
            lower.sward +
            lower.prairie
          assert.ok(undergrowth > sum(lower) * 0.25, 'No substantial ground foliage in view ' + id)
          assert.ok(pixels.wood + pixels.trunks + pixels.leafage > 500)
        }
        if (id === 5) assert.ok(pixels.wood > 10000 && pixels.relief > 1000)
        if (id === 9) assert.ok(pixels.shoots > sum(pixels) * 0.05, 'No close leaf mesh in view 9')
        views.push({ id, pixels, lower })
      }
      const all = tags.map((key) => [key, views.reduce((s, v) => s + v.pixels[key], 0)])
      assert.ok(all.every(([tag, n]) => tag === 'mulch' || n > 0))
      console.log(
        api,
        height,
        views.map((v) => ((100 * v.lower.relief) / sum(v.lower)).toFixed(2)).join(' '),
      )
      reports.push({ hardware, views })
      await page.close()
    }
  }
  writeFileSync(
    join(output, ['coverage', singleApi, singleHeight].filter(Boolean).join('-') + '.json'),
    JSON.stringify({ layers, reports }, null, 2) + '\n',
  )
} finally {
  await browser.close()
}
