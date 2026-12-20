import assert from 'node:assert/strict'
import { run, stats } from '../launch.mjs'
import { button, click, tool, download, shot, reveal, add } from '../actions.mjs'
import { openComposer, emptyBrowser, picker } from './composer-steps.mjs'
import { field, fill, select } from './steps.mjs'

await run(async ({ open, dir, save }) => {
  const page = await emptyBrowser(open)
  const before = await stats(page)
  const c = await openComposer(page)
  await fill(c, '패널 이름', '계기판')
  await fill(c, '패널 ID', 'instrument')
  const control = async (type, label, name) => {
    await click(c, type + ' 배치')
    await fill(c, '표시 이름', label)
    await select(c, '연결 종류', 'property')
    await fill(c, '속성 키', name)
  }
  await control('숫자 입력', '단계', 'strength')
  await fill(c, '최솟값', 10)
  await fill(c, '최댓값', 20)
  await control('값 표시', '표시 중', 'mode')
  await control('선택 목록', '방식', 'mode')
  await fill(c, '선택지', '낮,밤')
  await control('토글', '경보', 'alarm')
  await control('문자 입력', '별칭', 'caption')
  await shot(page, dir, 'design')
  await click(c, '패널 저장')
  await click(picker(page), '계기판 v1 추가')
  const a = tool(page, 'instrument-1')
  const value = field(a, '단계')
  await value.fill('1')
  await a.getByText(/settings.range/).waitFor({ timeout: 2500 })
  assert.ok(await button(a, '설정 적용').isDisabled())
  await value.fill('')
  await a.getByText(/settings.number/).waitFor()
  await shot(page, dir, 'incomplete')
  assert.equal(await value.inputValue(), '')
  assert.equal((await stats(page)).pending, 1)
  await value.fill('16')
  await select(a, '방식', '밤')
  await field(a, '경보').check()
  await fill(a, '별칭', '선체')
  await shot(page, dir, 'preview')
  assert.equal(await field(a, '표시 중').textContent(), '밤')
  await click(a, '설정 적용')
  const changed = await stats(page)
  assert.equal(changed.pending, 0)
  assert.equal(changed.revision, before.revision)
  const expected = { strength: 16, mode: '밤', alarm: true, caption: '선체' }
  const check = (notes) =>
    assert.deepEqual(notes.tools.find((t) => t.id === 'instrument-1').properties, expected)
  check(changed.notes)
  await value.fill('17')
  await click(a, '설정 취소')
  assert.equal(await value.inputValue(), '16')
  await add(page, '계기판 v1')
  const b = tool(page, 'instrument-2')
  assert.equal(await field(b, '단계').inputValue(), '')
  assert.equal(await field(b, '경보').isChecked(), false)
  await reveal(page, 'instrument-1')
  assert.equal(await field(a, '별칭').inputValue(), '선체')
  await shot(page, dir, 'isolated')
  const data = await download(page, dir, button(page, '배치 저장'), 'settings.editor.json')
  check(data.notes)
  await save('verified', {
    initialRevision: before.revision,
    afterRevision: (await stats(page)).revision,
    expected,
  })
  console.log('PASS typed per-instance settings, range, incomplete input, apply, cancel and save', dir)
})
