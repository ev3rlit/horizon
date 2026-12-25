// The integration test uses only the shipped single-file scene and user input.
import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { mkdir } from 'node:fs/promises'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

const file = pathToFileURL('artifacts/meridian-deformation.html')
await mkdir('artifacts/deformation', { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 720 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const state = () => page.evaluate(() => JSON.parse(document.querySelector('canvas').dataset.state))
  const light = {}
  for (const material of ['sand', 'snow', 'mud']) {
    await page.goto(file.href + '?qa&clean&view=8&surface=' + material)
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('canvas').dataset.state ?? '{}').frames >= 12,
    )
    const before = await state()
    assert.equal(before.deformation.material, material)
    assert.equal(before.deformation.computedTiles, 0)
    await page.keyboard.down('s')
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('canvas').dataset.state).foot >= 4,
    )
    await page.keyboard.up('s')
    await page.mouse.move(430, 65)
    await page.mouse.down()
    await page.mouse.move(430, 560)
    await page.mouse.up()
    const mark = await state()
    assert(mark.deformation.tiles > 0 && mark.deformation.computedTiles > 0)
    assert(mark.deformation.computedTiles < 1024)
    await page.waitForFunction(
      (n) => JSON.parse(document.querySelector('canvas').dataset.state).frames > n + 10,
      mark.frames,
    )
    const image = PNG.sync.read(
      await page.screenshot({ path: 'artifacts/deformation/meridian-' + material + '.png' }),
    )
    let green = 0
    for (let i = 1; i < image.data.length; i += 4) green += image.data[i]
    light[material] = green / (image.width * image.height)
    await page.keyboard.press('2')
    await page.waitForFunction(() => {
      const s = JSON.parse(document.querySelector('canvas').dataset.state)
      return s.h === 22 && s.deformation.computedTiles === 0
    })
    const deck = await state()
    assert.equal(deck.deformation.support, 22)
    assert.equal(deck.deformation.tiles, mark.deformation.tiles)
    await page.keyboard.press('8')
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('canvas').dataset.state).deformation.computedTiles > 0,
    )
    const back = await state()
    assert.equal(back.foot, mark.foot)
    assert.equal(back.deformation.tiles, mark.deformation.tiles)
    console.log(material, {
      steps: mark.foot,
      tiles: mark.deformation.tiles,
      reloaded: back.deformation.computedTiles,
      meanGreen: light[material],
    })
  }
  assert(
    light.snow > light.sand && light.sand > light.mud,
    'Expected material response in rendered pixels',
  )
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
