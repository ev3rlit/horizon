import assert from 'node:assert/strict'
import { run, ready, stats, settle } from './launch.mjs'
import { button, click, download, field, inputFile, loaded, shot } from './actions.mjs'

const tab = (page, n) => page.getByRole('tab', { name: '캔버스 ' + n, exact: true })
async function keepWorking(page) {
  const state = new Promise((resolve) => {
    function remove() {
      page.off('dialog', dialog)
      page.off('close', closed)
    }
    function dialog(d) {
      remove()
      resolve(d)
    }
    function closed() {
      remove()
      resolve(null)
    }
    page.on('dialog', dialog)
    page.on('close', closed)
  })
  await page.close({ runBeforeUnload: true })
  const dialog = await state
  if (!dialog) return false
  assert.equal(dialog.type(), 'beforeunload')
  await dialog.dismiss()
  await settle(page)
  return true
}
await run(async ({ open, dir, save }) => {
  const page = await open()
  await ready(page)
  const initial = await stats(page)
  await field(page, 'following').fill('530')
  assert.equal(await keepWorking(page), true, 'unconfirmed input is still in the browser')
  assert.equal(await field(page, 'following').inputValue(), '530')
  await click(page, '새 캔버스')
  await settle(page)
  assert.equal(await button(page, '배치 저장').getAttribute('data-dirty'), 'true')
  assert.equal(await tab(page, 1).getAttribute('aria-description'), '미확정 변경 있음')
  await shot(page, dir, 'hidden')
  await click(page, '미확정 변경 보기')
  await field(page, 'following').waitFor()
  assert.equal(await field(page, 'following').inputValue(), '530')
  await field(page, 'following').press('Escape')
  assert.equal(await keepWorking(page), true, 'canvas creation is a layout change')
  const desk = await download(page, dir, button(page, '배치 저장'), 'saved.editor.json')
  await tab(page, 2).click()
  assert.equal(await button(page, '배치 저장').getAttribute('data-dirty'), null)
  await click(page, '캔버스 메뉴')
  await click(page, '캔버스 이름 바꾸기')
  const name = page.getByRole('textbox', { name: '캔버스 이름' })
  await name.fill('좌표 확인')
  await name.press('Enter')
  assert.equal(await button(page, '배치 저장').getAttribute('data-dirty'), 'true')
  await click(page, '배치 실행 취소')
  assert.equal(await button(page, '배치 저장').getAttribute('data-dirty'), null)
  await tab(page, 1).click()
  await field(page, 'pinned').fill('510')
  await field(page, 'pinned').press('Enter')
  await loaded(page, 1)
  assert.equal(await keepWorking(page), true, 'committed game edits are not saved by layout export')
  const game = await download(page, dir, button(page, '월드 저장'), 'saved.world.json')
  assert.equal(game.architecture.features.find((t) => t.id === 'east-guard').height, 510)
  await settle(page)
  await tab(page, 2).click()
  const exported = await stats(page)
  assert.equal(await keepWorking(page), false, 'only changing the active canvas should allow exit')
  const fresh = await open()
  await ready(fresh)
  await inputFile(fresh, desk)
  await tab(fresh, 2).click()
  assert.equal(await button(fresh, '배치 저장').getAttribute('data-dirty'), null)
  const reopened = await stats(fresh)
  assert.equal(await keepWorking(fresh), false, 'an opened package starts clean')
  await save('report', { initial, exported, reopened })
  console.log(
    'PASS browser close guard for drafts, game, layout, recovery, saved navigation and reload',
    dir,
  )
})
