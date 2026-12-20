import assert from 'node:assert/strict'
import { run, ready, stats, settle } from './launch.mjs'
import { inspectorTabs, button, click, download, inputFile, shot } from './actions.mjs'

const strip = (page) => page.getByRole('tablist', { name: '캔버스 탭', exact: true })
const tab = (page, n) => strip(page).getByRole('tab', { name: '캔버스 ' + n, exact: true })
const selected = (page) => strip(page).getByRole('tab', { selected: true })
async function measure(page) {
  await settle(page)
  return selected(page).evaluate((el) => {
    const row = el.closest('[role=tablist]')
    const box = el.parentElement.getBoundingClientRect()
    const area = row.getBoundingClientRect()
    return {
      id: el.dataset.sheet,
      focused: document.activeElement === el,
      visible: box.left >= area.left - 1 && box.right <= area.right + 1,
      tab: [box.left, box.right],
      strip: [area.left, area.right],
      scroll: row.scrollLeft,
    }
  })
}
await run(async ({ open, dir, save }) => {
  const page = await open(1800, 910)
  await ready(page)
  const start = await stats(page)
  await inputFile(page, inspectorTabs(start.workspace, 16))
  await tab(page, 16).waitFor()
  await tab(page, 16).focus()
  const steps = {}
  steps.large = await measure(page)
  await page.setViewportSize({ width: 1024, height: 840 })
  steps.narrow = await measure(page)
  await shot(page, dir, 'narrow')
  await page.keyboard.press('Delete')
  steps.closed = await measure(page)
  await tab(page, 15).press('F2')
  const title = page.getByRole('textbox', { name: '캔버스 이름' })
  await title.fill('첨탑 높이 여러 시점 확인')
  await title.press('Enter')
  steps.renamed = await measure(page)
  await selected(page).press('F2')
  await title.press('Escape')
  steps.cancelled = await measure(page)
  await selected(page).press('Alt+PageUp')
  steps.previous = await measure(page)
  await selected(page).press('Alt+PageDown')
  steps.next = await measure(page)
  await save('focus', steps)
  console.log(steps)
  for (const [name, state] of Object.entries(steps)) {
    assert.ok(state.visible, name + ' selected tab must be in view')
    assert.ok(state.focused, name + ' keyboard should stay on selected tab')
  }
  assert.equal(steps.previous.id, 'canvas-14')
  assert.equal(steps.next.id, 'canvas-15')
  await page.keyboard.press('Home')
  assert.equal((await measure(page)).id, 'canvas-1')
  await page.keyboard.press('End')
  await page.keyboard.press('Alt+Shift+ArrowLeft')
  await settle(page)
  assert.equal(await strip(page).getByRole('tab').nth(13).getAttribute('data-sheet'), 'canvas-15')
  assert.ok((await measure(page)).focused)
  await page.keyboard.press('Alt+Shift+ArrowRight')
  assert.equal((await measure(page)).id, 'canvas-15')
  await page.setViewportSize({ width: 375, height: 810 })
  const phone = await measure(page)
  await shot(page, dir, 'phone')
  assert.ok(phone.visible)
  await page.setViewportSize({ width: 1350, height: 900 })
  await selected(page).press('Control+Backslash')
  await settle(page)
  assert.equal(await strip(page).count(), 2)
  const focus = () => page.evaluate(() => document.activeElement?.getAttribute('data-sheet'))
  assert.equal(await focus(), 'canvas-15')
  const sizes = []
  for (const width of [932, 1300, 375, 1440, 952, 965]) {
    await page.setViewportSize({ width, height: 792 })
    await settle(page)
    sizes.push({ width, active: await focus(), groups: await strip(page).count() })
  }
  await save('resize', sizes)
  for (const state of sizes) {
    assert.equal(state.active, 'canvas-15', JSON.stringify(state))
    assert.equal(state.groups, state.width < 960 ? 1 : 2)
  }
  await page.keyboard.press('Delete')
  await settle(page)
  assert.equal(await strip(page).count(), 1)
  assert.ok((await measure(page)).focused)
  await page.keyboard.press('Alt+n')
  await settle(page)
  assert.ok((await measure(page)).focused)
  await click(page, '배치 실행 취소')
  const saved = await download(page, dir, button(page, '배치 저장'), 'stack.json')
  assert.equal(saved.notes.tabs.length, 14)
  const final = await stats(page)
  assert.equal(final.revision, start.revision)
  assert.equal(final.installations, start.installations)
  await save('report', { steps, phone, sizes, final })
  console.log('PASS keyboard focus after rename/close/split, resize overflow and reordering', dir)
})
