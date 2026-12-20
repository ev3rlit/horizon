import { run, ready, settle } from './launch.mjs'
import { inputFile, shot } from './actions.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
const example = JSON.parse(
  await readFile(
    new URL('../../../docs/features/spatial-editor/boreal.workspace.json', import.meta.url),
  ),
)
await run(async ({ open, dir }) => {
  const page = await open(375, 750)
  await ready(page)
  example.objects.push({ ...example.objects[1], id: 'another' })
  example.layout.children.push({ position: [-390, 0], size: [360, 320], content: { ref: 'another' } })
  await inputFile(page, example)
  await page.locator('nav button').nth(4).waitFor()
  await settle(page)
  const tabs = await page
    .locator('nav button')
    .evaluateAll((items) =>
      items.map((el) => ({ name: el.innerText, w: el.clientWidth, content: el.scrollWidth })),
    )
  console.log(tabs)
  await shot(page, dir, 'small')
  assert.ok(tabs.every((t) => t.content <= t.w))
  assert.equal(new Set(tabs.map((t) => t.name)).size, tabs.length)
  await page.locator('nav button').nth(3).click()
  await page.locator('[data-tool="another"]').waitFor()
  await shot(page, dir, 'copy')
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 750 })
    await settle(page)
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll('header,.top-left,.top-right,footer')].map((el) => ({
        name: el.className || el.tagName,
        width: el.clientWidth,
        content: el.scrollWidth,
      })),
    )
    assert.ok(
      sizes.every((item) => item.content <= item.width + 1),
      JSON.stringify({ width, sizes }),
    )
  }
})
