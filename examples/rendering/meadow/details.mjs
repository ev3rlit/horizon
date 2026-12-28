import { strict as assert } from 'node:assert'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startBrowser, renderPage, output } from './test-browser.mjs'
import { inspect } from './read-layers.mjs'

const [api = 'webgpu', size = '2160', option = 'color', selection, reach = '2'] = process.argv.slice(2)
const height = Number(size)
assert.ok([1080, 2160].includes(height) && ['webgpu', 'webgl2'].includes(api))
assert.ok(['1', '2', '4', '8'].includes(reach))
const mask = option === 'mask'
const browser = await startBrowser()
try {
  const { page, hardware, check } = await renderPage(
    browser,
    api,
    height,
    '&wind=0&time=1.875&paused=1&reach=' + reach + (mask ? '&layers=1' : ''),
  )
  await page.addStyleTag({ content: '.hud,#stick{display:none!important}' })
  const shots = []
  const settle = async (after) => {
    await page.waitForFunction(
      (start) =>
        document.body.dataset.error ||
        (+document.body.dataset.frames > start && document.body.dataset.settled === '1'),
      after,
    )
    await check()
  }
  await settle(0)
  for (const [name, id, dx, dy, wheel] of [
    ['grove', 3, 542, -299, 0],
    ['eye', 3, 0, 0, 0],
    ['blade', 2, 93, 162, 258],
    ['base', 1, 342, 201, 1760],
    ['sun', 1, -604, 76, 534],
    ['shrub', 7, 60, 121, 68],
    ['treeline', 1, 0, 0, 0],
    ['slope', 4, 0, 0, 0],
    ['aerial', 5, 0, 0, 0],
    ['rim', 8, 0, 0, 0],
    ['canopy', 9, 0, 0, 0],
    ['oblique', 3, 107, 310, -1743],
    ['zenith', 3, -41, 516, -1920],
  ]) {
    if (selection && !selection.split(',').includes(name)) continue
    if (id === 9 && !(await page.locator('#shots button').nth(8).count())) continue
    const start = await page.evaluate(() => +document.body.dataset.frames)
    await page.keyboard.press(String(id))
    if (dx || dy) {
      const x = (height * 8) / 9,
        y = height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + dx, y + dy)
      await page.mouse.up()
    }
    if (wheel) await page.mouse.wheel(0, wheel)
    await settle(start)
    const row = await page.evaluate(() => {
      const { pose, view, triangles, time, wind, candidates } = window.framesForTest.at(-1)
      return {
        pose,
        view,
        triangles,
        time,
        wind,
        candidates,
        individualLeaves: +document.body.dataset.leaves || 0,
        submittedColorLeaves: +document.body.dataset.visibleLeaves || 0,
      }
    })
    assert.equal(row.view, id)
    assert.equal(row.time, 1.875)
    assert.equal(row.wind, false)
    const stem = [api, size, name, option].join('-')
    const bytes = await page.screenshot({ path: join(output, stem + '.png') })
    const coverage = mask ? inspect(bytes, hardware.size) : undefined
    if (!mask) await page.screenshot({ path: join(output, stem + '.jpg'), quality: 96 })
    console.log(
      name,
      row.individualLeaves,
      row.triangles,
      coverage?.pixels.shoots ?? '-',
      coverage?.pixels.detail ?? '-',
    )
    shots.push({ name, ...row, coverage })
  }
  await page.close()
  writeFileSync(
    join(output, ['details', api, size, option, selection].filter(Boolean).join('-') + '.json'),
    JSON.stringify({ hardware, shots }, null, 2) + '\n',
  )
} finally {
  await browser.close()
}
