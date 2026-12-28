// Compare production builds with the same settings and clock. Rendering
// order may change which of two coplanar fragments wins at exactly equal Z.
import { strict as assert } from 'node:assert'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { startBrowser, renderPage, output } from './test-browser.mjs'

const [left, right, api = 'webgpu', h = '2160'] = process.argv.slice(2)
assert.ok(left && right && left !== right, 'Pass two graphics production bundle directories')
const browser = await startBrowser()
function compare(a, b) {
  const lhs = PNG.sync.read(a),
    rhs = PNG.sync.read(b)
  const pixels = lhs.width * lhs.height
  assert.equal(lhs.width, rhs.width)
  assert.equal(lhs.height, rhs.height)
  let changed = 0,
    over3 = 0,
    peak = 0,
    total = 0
  for (let i = 0; i < lhs.data.length; i += 4) {
    let high = 0
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(lhs.data[i + c] - rhs.data[i + c])
      high = Math.max(high, d)
      total += d
    }
    if (high) changed++
    if (high > 3) over3++
    peak = Math.max(peak, high)
  }
  return { pixels, changed, over3, peak, mae: total / (3 * pixels) }
}
const comparisons = []
try {
  for (const layers of [false, true]) {
    const shots = []
    const hardware = []
    for (const build of [left, right]) {
      process.env.WILDERNESS_BUILD = build
      const desc = await renderPage(
        browser,
        api,
        +h,
        '&time=1.875&paused=1' + (layers ? '&layers=1' : ''),
      )
      const { page, check } = desc
      hardware.push(desc.hardware)
      await page.addStyleTag({ content: '.hud,#stick{display:none!important}' })
      const rows = []
      for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const initial = await page.evaluate(() => +document.body.dataset.frames)
        await page.keyboard.press(String(id))
        await page.waitForFunction(
          ({ id, initial }) => {
            const s = document.body.dataset
            return s.error || (+s.view === id && +s.frames > initial && s.settled === '1')
          },
          { id, initial },
        )
        await check()
        const { pose, candidates, triangles } = await page.evaluate(() => window.framesForTest.at(-1))
        const png = await page.screenshot()
        rows.push({ id, pose, candidates, triangles, png })
      }
      await page.close()
      shots.push(rows)
    }
    assert.notEqual(hardware[0].bundle, hardware[1].bundle)
    const records = shots[0].map(({ id, pose, candidates, triangles, png }, i) => {
      const other = shots[1][i]
      assert.equal(id, other.id)
      assert.deepEqual(pose, other.pose)
      const delta = compare(png, other.png)
      console.log(
        layers ? 'class' : 'color',
        id,
        candidates,
        '→',
        other.candidates,
        delta.changed,
        delta.over3,
        delta.mae,
      )
      return {
        id,
        pose,
        candidates: [candidates, other.candidates],
        triangles: [triangles, other.triangles],
        ...delta,
      }
    })
    comparisons.push({ layers, hardware, records })
  }
  writeFileSync(
    join(output, 'compare-' + api + '-' + h + '.json'),
    JSON.stringify(comparisons, null, 2) + '\n',
  )
} finally {
  await browser.close()
}
