import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { renderPage, startBrowser, output } from './test-browser.mjs'

const browser = await startBrowser()
try {
  const { page, check, hardware } = await renderPage(
    browser,
    'webgpu',
    1080,
    '&paused=1&time=1.875',
    'editor',
  )
  const settled = () => page.waitForFunction(() => document.body.dataset.settled === '1')
  await settled()
  // The demo hides the HUD while the cursor is idle during shader compilation.
  await page.mouse.move(75, 85)
  const panel = page.locator('#plant-inspector')
  assert.ok(await panel.isVisible())
  const dock = await page.locator('#dock').boundingBox()
  assert.ok(dock.y > 940 && dock.width > 192 && dock.height > 39)
  await page.locator('#inspect').click()
  assert.ok(await panel.isHidden())
  await page.locator('#inspect').click()
  assert.ok(await panel.isVisible())
  assert.match(await panel.locator('code').innerText(), /planting.ts.*blades.height/)
  await page.screenshot({ path: join(output, 'editor.jpg'), quality: 92 })
  await page.addStyleTag({ content: '.hud,#stick,#plant-inspector{display:none!important}' })
  const rows = []
  for (const [field, view] of [
    ['blades', 1],
    ['ears', 1],
    ['forbs', 7],
    ['tufts', 1],
    ['wind', 1],
    ['blades', 2],
    ['wind', 3],
  ]) {
    const frame = await page.evaluate(() => Number(document.body.dataset.frames))
    await page.keyboard.press(String(view))
    await page.waitForFunction(
      (f) => +document.body.dataset.frames > f && document.body.dataset.settled === '1',
      frame,
    )
    const reference = await page.screenshot()
    const value = await panel.evaluate((p, k) => {
      const select = p.querySelector('select')
      select.value = k
      select.dispatchEvent(new Event('change'))
      const input = p.querySelector('input')
      const previous = input.value
      input.value = k === 'wind' ? '0' : '1.04'
      input.dispatchEvent(new Event('input'))
      return {
        previous,
        value: input.value,
        path: p.querySelector('code').textContent,
        frame: +document.body.dataset.frames,
      }
    }, field)
    await page.waitForFunction(
      (f) => +document.body.dataset.frames > f && document.body.dataset.settled === '1',
      value.frame,
    )
    assert.ok(!reference.equals(await page.screenshot()), field + ' must change the actual render')
    const after = await panel.evaluate((el) => {
      el.querySelector('button').click()
      return +document.body.dataset.frames
    })
    await page.waitForFunction(
      (f) => +document.body.dataset.frames > f && document.body.dataset.settled === '1',
      after,
    )
    assert.equal(await panel.locator('input').inputValue(), value.previous)
    assert.ok(reference.equals(await page.screenshot()), field + ' should restore the original render')
    rows.push({ field, view, ...value, changed: true, identicalOnRestore: true })
    console.log(field, 'edit/restore OK')
  }
  await check()
  writeFileSync(join(output, 'editor.json'), JSON.stringify({ hardware, rows }, null, 2) + '\n')
} finally {
  await browser.close()
}
