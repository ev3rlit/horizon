import assert from 'node:assert/strict'
import { run, ready, stats, settle } from './launch.mjs'
import { inspectorTabs, button, click, download, inputFile, shot } from './actions.mjs'
const strip = (p) => p.getByRole('tablist', { name: '캔버스 탭', exact: true })
const tab = (p, n) => strip(p).getByRole('tab', { name: '캔버스 ' + n, exact: true })
const scroll = (p) =>
  strip(p).evaluate((el) => ({ x: el.scrollLeft, max: el.scrollWidth - el.clientWidth }))
const order = (p) =>
  strip(p)
    .getByRole('tab')
    .evaluateAll((items) => items.map((t) => t.dataset.sheet))
const edge = async (page, n, side) => {
  const row = await strip(page).boundingBox()
  const from = await tab(page, n).boundingBox()
  const x = from.x + from.width * 0.5,
    y = from.y + from.height * 0.5
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + (side === 'left' ? -10 : 10), y, { steps: 4 })
  await page.mouse.move(row.x + (side === 'left' ? 14 : row.width - 14), y, { steps: 8 })
  await page.waitForFunction(
    (side) => {
      const el = document.querySelector('[role=tablist][aria-label="캔버스 탭"]')
      return (side === 'left' ? el.scrollLeft : el.scrollWidth - el.clientWidth - el.scrollLeft) < 1
    },
    side,
    { timeout: 4000 },
  )
  await settle(page)
}
await run(async ({ open, dir, save }) => {
  const page = await open(1040, 820)
  await ready(page)
  const initial = await stats(page)
  await inputFile(page, inspectorTabs(initial.workspace, 23))
  await tab(page, 23).waitFor()
  await settle(page)
  const start = await stats(page)
  const sequence = await order(page)
  const distance = await scroll(page)
  assert.ok(distance.max > 1600 && distance.x > 1600)
  await edge(page, 23, 'left')
  await shot(page, dir, 'before')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await settle(page)
  assert.equal(await page.locator('.tab-target').count(), 0)
  assert.deepEqual(await order(page), sequence)
  assert.equal((await stats(page)).layoutRevision, start.layoutRevision)
  const cancelled = await scroll(page)
  assert.equal(cancelled.x, cancelled.max, 'on cancellation return to the active tab')
  await edge(page, 23, 'left')
  await page.mouse.up()
  await settle(page)
  const moved = await order(page)
  assert.deepEqual(moved, [sequence.at(-1), ...sequence.slice(0, -1)])
  assert.equal((await stats(page)).layoutRevision, start.layoutRevision + 1)
  await edge(page, 23, 'right')
  await shot(page, dir, 'after')
  await page.mouse.up()
  await settle(page)
  assert.deepEqual(await order(page), sequence)
  await click(page, '배치 실행 취소')
  await settle(page)
  assert.deepEqual(await order(page), moved)
  const result = await download(page, dir, button(page, '배치 저장'), 'reordered.editor.json')
  assert.deepEqual(
    result.notes.tabs.map((t) => t.id),
    moved,
  )
  const end = await stats(page)
  assert.equal(end.revision, initial.revision)
  assert.equal(end.installations, initial.installations)
  await save('report', { sequence, distance, cancelled, moved, end })
  console.log(
    'PASS long-distance native drag, stationary edge, Escape, both orders and single undo',
    dir,
  )
})
