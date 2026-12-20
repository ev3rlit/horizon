import assert from 'node:assert/strict'
import { run, ready, stats, settle } from './launch.mjs'
import { button, click, download, shot, tool, reveal } from './actions.mjs'
import example from '../examples/two-canvases.commands.json' with { type: 'json' }
const tab = (page, name) => page.getByRole('tab', { name, exact: true })
const groups = (page) => page.getByRole('tablist', { name: '캔버스 탭', exact: true })
const send = (page, kind, data) =>
  page.locator('input[aria-label="' + kind + ' 파일"]').setInputFiles({
    name: 'canvas.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
const project = async (page, item) => {
  await click(page, '프로젝트 메뉴')
  await click(page, item)
}
await run(async ({ open, dir, save }) => {
  const page = await open(1600, 968)
  await ready(page)
  const initial = await stats(page)
  await project(page, '명령 검토')
  await send(page, '명령', example)
  await page.getByLabel('building 선택').uncheck()
  await page.getByLabel('compare 선택').uncheck()
  await click(page, '변경 검토')
  await shot(page, dir, 'review')
  await click(page, '선택한 변경 적용')
  await tool(page, 'surface').waitFor()
  const result = await download(page, dir, button(page, '배치 저장'), 'two.editor.json')
  assert.deepEqual(result.workspace.layout.children[0], initial.workspace.layout)
  assert.equal(result.notes.tabs[1].title, '설경')
  assert.equal(result.notes.tools[0].id, 'surface')
  const state = await stats(page)
  await project(page, '명령 검토')
  await send(page, '명령', {
    ...example,
    base: { ...example.base, layout: state.layoutRevision },
    steps: [{ kind: 'tool.add', id: 'more', as: 'far', tool: 'assets' }],
  })
  await click(page, '변경 검토')
  await page.getByText(/canvas.ambiguous/).waitFor()
  await click(page, '검토 취소')
  assert.deepEqual((await stats(page)).workspace, result.workspace)
  await tab(page, '설경').press('F2')
  const name = page.getByRole('textbox', { name: '캔버스 이름' })
  await name.fill('취소')
  await name.press('Escape')
  await tab(page, '설경').waitFor()
  await tab(page, '캔버스 1').click()
  await reveal(page, '설경')
  assert.equal(await tab(page, '설경').getAttribute('aria-selected'), 'true')
  const panel = page.getByRole('tabpanel', { name: '설경', exact: true })
  await tab(page, '설경').dragTo(panel, {
    targetPosition: { x: (await panel.boundingBox()).width - 12, y: 170 },
  })
  await settle(page)
  assert.equal(
    await groups(page).count(),
    2,
    'dragging an active tab to its own edge must split the group',
  )
  await shot(page, dir, 'edge')
  await click(page.getByRole('group', { name: '설경 그룹', exact: true }), '캔버스 메뉴')
  await click(page, '모든 그룹 합치기')
  assert.equal(await groups(page).count(), 1)
  await tab(page, '설경').press('Control+Backslash')
  assert.equal(await groups(page).count(), 2)
  await click(page, '배치 실행 취소')
  await tab(page, '설경').click({ button: 'right' })
  await click(page, '캔버스 복제')
  assert.equal(await tab(page, '캔버스 3').getAttribute('aria-selected'), 'true')
  await tab(page, '캔버스 3').press('Delete')
  assert.equal(await tab(page, '캔버스 3').count(), 0)
  await settle(page)
  const beforeMerge = await stats(page)
  await project(page, '패키지 가져오기')
  await send(page, '패키지', result)
  await page.getByLabel('도구 접두어').fill('extra')
  await click(page, '패키지 적용')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await settle(page)
  assert.equal(await groups(page).count(), 2)
  assert.equal(await groups(page).getByRole('tab').count(), 4)
  assert.equal(await tab(page, 'extra · 설경').getAttribute('aria-selected'), 'true')
  await reveal(page, 'extra-surface')
  await tool(page, 'extra-surface').waitFor()
  const merged = await download(page, dir, button(page, '배치 저장'), 'merged.editor.json')
  assert.deepEqual(merged.workspace.layout.children[0], beforeMerge.workspace.layout)
  assert.equal(merged.notes.tabs.length, 4)
  await shot(page, dir, 'merged')
  await click(page, '배치 실행 취소')
  const undone = await stats(page)
  assert.deepEqual(undone.workspace, beforeMerge.workspace)
  assert.equal(undone.revision, 0)
  assert.equal(undone.installations, initial.installations)
  await save('report', { initial, state, beforeMerge, undone })
  console.log('PASS scoped commands, own tab drag, keyboard, copy, search, merge and undo', dir)
})
