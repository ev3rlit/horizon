import assert from 'node:assert/strict'
import { run, ready, stats } from './launch.mjs'
import { click, tool, button, download, inputFile } from './actions.mjs'

await run(async ({ open, dir }) => {
  const page = await open(1440, 900, '&project=open')
  await page.goto(new URL('/tests/project-tools.html?measure&gl', page.url()).href)
  await ready(page)
  await click(page, '도구 추가')
  await click(page, '계수기 v1 추가')
  const counter = tool(page, 'counter-1')
  await click(counter, 'counter-1 · 0')
  await button(counter, 'counter-1 · 1').waitFor()
  const saved = await download(page, dir, button(page, '배치 저장'), 'counter.editor.json')
  assert.equal(saved.notes.tools.find((t) => t.id === 'counter-1').properties.count, 1)
  await click(counter, 'counter-1 · 1')
  await button(counter, 'counter-1 · 2').waitFor()
  await inputFile(page, saved)
  await button(counter, 'counter-1 · 1').waitFor()
  assert.equal((await stats(page)).revision, 0)
})
