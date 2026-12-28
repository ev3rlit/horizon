// Exercise the same mouse, wheel and HUD that a visitor gets. Positions here
// are relative motions off the menu poses, never calls into the renderer.
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { startBrowser, renderPage, output } from './test-browser.mjs'

const browser = await startBrowser()
try {
  const { page, check, advance, hardware } = await renderPage(browser, 'webgpu', 1080)
  await advance(35)
  const shots = []
  const hide = await page.addStyleTag({ content: '.hud,#stick{display:none!important}' })
  for (const [name, view, dx, dy, wheel] of [
    ['soil', 1, 342, 201, 1760],
    ['backlit', 1, -594, -91, 73],
    ['thicket', 3, 917, 42, 225],
    ['ferns', 3, -276, 215, 907],
    ['ridge', 4, -897, 141, -541],
    ['survey', 5, 400, 300, -912],
    ['vertical', 5, -367, 401, 77],
  ]) {
    await page.keyboard.press(String(view))
    await advance(2)
    await page.mouse.move(960, 512)
    await page.mouse.down()
    await page.mouse.move(960 + dx, 512 + dy, { steps: 12 })
    await page.mouse.up()
    await page.mouse.wheel(0, wheel)
    await advance(30)
    const row = await page.evaluate(() => window.framesForTest.at(-1))
    assert.equal(row.view, view)
    assert.ok(row.pose.height >= 0.17 && row.pose.height <= 500)
    const picture = await page.screenshot({ path: join(output, name + '.jpg'), quality: 93 })
    assert.ok(picture.byteLength > 65000, name)
    shots.push({ name, view, pose: row.pose, candidates: row.candidates, bytes: picture.byteLength })
  }
  await hide.evaluate((el) => el.remove())
  await page.mouse.move(93, 65)
  await page.locator('#tools').click()
  const ready = () =>
    page.waitForFunction(
      () => document.body?.dataset.demo === 'D21' && +document.body.dataset.frames > 3,
    )
  await Promise.all([page.waitForURL('**/*reach=4*'), page.selectOption('#reach', '4')])
  await ready()
  assert.equal(await page.locator('body').getAttribute('data-reach'), '4')
  await page.mouse.move(93, 65)
  await page.locator('#tools').click()
  await Promise.all([page.waitForURL('**/*api=webgl2*'), page.selectOption('#api', 'webgl2')])
  await ready()
  assert.equal(await page.locator('#api').inputValue(), 'webgl2')
  await page.mouse.move(85, 91)
  await page.locator('#gallery').click()
  await page.locator('#catalogue a[aria-label="D08"]').click()
  await page.waitForSelector('#list')
  await page.waitForFunction(
    () => document.querySelector('#busy')?.hidden || document.body.dataset.error,
  )
  await check()
  await page.mouse.move(90, 99)
  await page.locator('#list').click()
  assert.equal(await page.locator('#catalogue a').count(), 20)
  assert.equal(await page.locator('#catalogue a[aria-label^="D09"]').count(), 0)
  await page.locator('#catalogue a[aria-label^="D21"]').click()
  await ready()
  assert.equal(await page.locator('#api').inputValue(), 'webgl2')
  assert.equal(await page.locator('#size').inputValue(), '1080')
  const gallery = ['D21', 'D08', 'D21']
  await check()
  writeFileSync(
    join(output, 'explore.json'),
    JSON.stringify({ hardware, shots, gallery }, null, 2) + '\n',
  )
  console.log('OK', shots.length, 'manual camera poses, reach and API changes')
} finally {
  await browser.close()
}
