import assert from 'node:assert/strict'
import { run, ready, settle, stats } from './launch.mjs'
import {
  add,
  button,
  click,
  closeTool,
  download,
  field,
  loaded,
  reveal,
  shot,
  tool,
} from './actions.mjs'
await run(async ({ open, dir, save }) => {
  const page = await open()
  await ready(page)
  const initial = await stats(page)
  await add(page, '계층')
  const tree = tool(page, 'hierarchy-1')
  await click(tree, 'east-guard 선택')
  await click(tree, '구조물 복제')
  const input = tree.getByLabel('새 구조물 ID')
  await input.fill('east-field')
  await tree.getByLabel('X 이동 (m)').fill('242.5')
  await click(tree, 'west-guard 선택')
  await click(page, '탭 배치')
  await settle(page)
  await click(page, '캔버스 배치')
  await reveal(page, 'hierarchy-1')
  assert.equal(await input.isVisible(), true, 'copy in progress must survive a tab switch')
  assert.equal(await input.inputValue(), 'east-field')
  assert.equal(await tree.getByLabel('X 이동 (m)').inputValue(), '242.5')
  await closeTool(page, 'hierarchy-1')
  const alert = page.getByRole('alert')
  assert.match(await alert.innerText(), /draft.pending.*hierarchy-1/)
  await click(page, '오류 닫기')
  await click(tree, '사본 만들기')
  await loaded(page, 1)
  const copy = await download(page, dir, button(page, '월드 저장'), 'copy.world.json')
  const east = copy.architecture.features.find((t) => t.id === 'east-guard')
  assert.deepEqual(copy.architecture.features.at(-1), {
    ...east,
    id: 'east-field',
    base: [east.base[0] + 242.5, ...east.base.slice(1)],
  })
  await click(tree, '구조물 복제')
  await input.fill('new-east')
  await reveal(page, 'pinned')
  await field(page, 'pinned').fill('522')
  await field(page, 'pinned').press('Enter')
  await loaded(page, 2)
  await reveal(page, 'hierarchy-1')
  await click(tree, '사본 만들기')
  assert.match(await alert.innerText(), /revision.conflict.*east-field/)
  assert.equal(await input.inputValue(), 'new-east')
  await shot(page, dir, 'copy-conflict')
  await click(page, '오류 닫기')
  await click(tree, '복제 취소')
  await closeTool(page, 'hierarchy-1')
  await add(page, '게임 UI')
  const ui = tool(page, 'ui-1')
  await click(ui, 'UI 선언 편집')
  const json = ui.getByLabel('UI 선언 JSON')
  const text = await json.inputValue()
  await json.fill(text.replace('구름량', '오늘의 날씨'))
  await click(ui, 'UI 적용')
  await closeTool(page, 'ui-1')
  assert.equal(
    await ui.isVisible(),
    true,
    'a validated UI file stays resident until exported or discarded',
  )
  assert.match(await alert.innerText(), /ui.unsaved.*ui-1/)
  await shot(page, dir, 'ui-unsaved')
  await click(page, '오류 닫기')
  await click(ui, '저장한 UI로 복원')
  assert.equal(await json.inputValue(), text)
  await click(ui, 'UI 실행 취소')
  const file = await download(page, dir, button(ui, 'UI 저장'), 'weather.ui.json')
  assert.match(JSON.stringify(file), /오늘의 날씨/)
  await closeTool(page, 'ui-1')
  assert.equal(await ui.count(), 0)
  await add(page, '게임 UI')
  await click(ui, 'UI 선언 편집')
  assert.equal(await json.inputValue(), text)
  await ui.getByLabel('UI 파일').setInputFiles(dir + '/weather.ui.json')
  await click(ui, 'UI 적용')
  assert.deepEqual(JSON.parse(await json.inputValue()), file)
  const end = await stats(page)
  assert.equal(end.revision, 2)
  assert.equal(end.installations, 3)
  assert.equal(JSON.stringify(end.workspace).includes('오늘의 날씨'), false)
  await save('report', { initial, end })
  console.log('PASS hierarchy draft, conflict and UI file lifecycle')
})
