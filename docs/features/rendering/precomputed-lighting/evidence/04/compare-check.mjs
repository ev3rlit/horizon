// Review the evidence viewer with unmodified, local screenshots.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { browserJob } from './browser.mjs'
const root = fileURLToPath(new URL('.', import.meta.url))
const j = { size: [1440, 900], errors: [] }
await browserJob(root, '04 / local still comparison', j, async (page, url) => {
  await page.goto(url + 'compare.html')
  const wait = () => page.locator('figure[aria-busy="false"]').waitFor({ timeout: 6000 })
  await wait()
  for (const [shot, w, h] of [
    ['tower', 1280, 1920],
    ['basin', 2582, 1080],
    ['detail', 1400, 1960],
  ]) {
    await page.locator('[data-shot="' + shot + '"]').click()
    await wait()
    for (const prev of ['b0', 'b2', 'b3']) {
      await page.locator('#previous').selectOption(prev)
      await wait()
      const pictures = await page
        .locator('img')
        .evaluateAll((nodes) =>
          nodes.map((img) => [img.getAttribute('src'), img.naturalWidth, img.naturalHeight]),
        )
      assert.deepEqual(pictures, [
        ['b6/' + shot + '.png', w, h],
        [prev + '/' + shot + '.png', w, h],
      ])
    }
    const box = await page.locator('figure').boundingBox()
    const slider = page.locator('#cut')
    await slider.press('Home')
    assert.equal(await slider.inputValue(), '0')
    await slider.press('End')
    assert.equal(await slider.inputValue(), '100')
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.48)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.48, { steps: 4 })
    await page.mouse.up()
    assert(Math.abs(Number(await slider.inputValue()) - 25) < 1)
    await page.locator('#scale').click()
    const native = await page.locator('figure').boundingBox()
    assert.deepEqual([native.width, native.height], [w, h])
    await page.locator('#scale').click()
    console.log(shot, w, h, 'ok')
  }
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await page.locator('[data-shot="basin"]').click()
    await wait()
    const size = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ])
    assert.deepEqual(size, [width, 844])
  }
})
console.log('drag, keyboard, native grid and mobile', j.errors)
