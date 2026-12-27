import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { run, ready, stats, settle } from './launch.mjs'
import { button, click, field, inputFile, shot, loaded, download } from './actions.mjs'
const tabs = (page) => page.getByRole('tablist', { name: '캔버스 탭', exact: true })
const enter = async (open, file) => {
  const page = await open(1520, 920, '&project=open')
  await page.getByLabel('프로젝트 월드 파일').setInputFiles(file)
  await ready(page)
  return page
}
await run(async ({ open, dir, save }) => {
  const page = await open(1520, 920)
  await ready(page)
  await field(page, 'pinned').fill('510')
  await field(page, 'pinned').press('Enter')
  await loaded(page, 1)
  await click(page, '오른쪽으로 분할')
  await click(page, '도구 추가')
  await click(page, '새 탭에서 열기')
  await click(page, '신호 연결 추가')
  await page.getByRole('tab', { name: '신호 연결' }).waitFor()
  const [file] = await Promise.all([page.waitForEvent('download'), click(page, '월드 저장')])
  const name = file.suggestedFilename(),
    path = join(dir, name)
  await file.saveAs(path)
  const data = await readFile(path)
  const stored = JSON.parse(data)
  assert.equal(stored.architecture.features.find((t) => t.id === 'east-guard').height, 510)
  assert.equal(stored.architecture.features.find((t) => t.id === 'west-guard').height, 470)
  assert.ok(!('workspace' in stored) && !('notes' in stored))
  const desk = await download(page, dir, button(page, '배치 저장'), 'studio.editor.json')
  assert.equal(desk.version, 3)
  assert.equal(desk.workspace.version, 2)
  assert.deepEqual(desk.workspace.layout.children[1].children[0], { kind: 'canvas', children: [] })
  const fresh = await enter(open, path)
  const first = await stats(fresh)
  await inputFile(fresh, desk)
  await settle(fresh)
  await save('reopen', {
    file: name,
    expected: desk.workspace.documents.world,
    opened: first.workspace.documents.world,
    problem: await fresh.getByRole('alert').allTextContents(),
  })
  assert.equal(first.workspace.documents.world, desk.workspace.documents.world)
  await fresh.getByRole('tab', { name: '신호 연결' }).waitFor()
  assert.equal(await tabs(fresh).count(), 2)
  assert.equal(await field(fresh, 'pinned').inputValue(), '510')
  assert.equal(await field(fresh, 'following').inputValue(), '470')
  assert.deepEqual(await download(fresh, dir, button(fresh, '배치 저장'), 'reopened.editor.json'), desk)
  await shot(fresh, dir, 'restored')
  const changed = await enter(open, {
    name: '겨울 사본 (2).json',
    mimeType: 'application/json',
    buffer: data,
  })
  const before = await stats(changed)
  await inputFile(changed, desk)
  const confirm = changed.getByRole('dialog', { name: '월드 참조 확인' })
  await confirm.waitFor()
  assert.equal((await stats(changed)).layoutRevision, 0)
  assert.equal(await confirm.getByLabel('가져오기 방식').inputValue(), 'replace')
  assert.equal(await confirm.getByLabel('도구 접두어').inputValue(), '')
  assert.equal(await confirm.getByLabel('unselected 고정 대상').count(), 0)
  await shot(changed, dir, 'confirm')
  await click(confirm, '닫기')
  assert.deepEqual((await stats(changed)).workspace, before.workspace)
  await inputFile(changed, desk)
  await click(confirm, '패키지 적용')
  await changed.getByRole('tab', { name: '신호 연결' }).waitFor()
  assert.equal(await tabs(changed).count(), 2)
  assert.equal(await field(changed, 'pinned').inputValue(), '510')
  const resolved = await download(changed, dir, button(changed, '배치 저장'), 'relinked.editor.json')
  assert.equal(resolved.workspace.documents.world, 'worlds/겨울 사본 (2).json')
  assert.deepEqual(resolved.workspace.layout, desk.workspace.layout)
  assert.deepEqual(resolved.notes, desk.notes)
  assert.equal((await stats(changed)).revision, 0)
  assert.equal((await stats(changed)).installations, 1)
  await click(changed, '배치 실행 취소')
  assert.deepEqual((await stats(changed)).workspace, before.workspace)
  await save('report', { file: name, restored: await stats(fresh), renamed: await stats(changed) })
  console.log(
    'PASS actual suggested filenames, saved 510/470 + tabs, explicit relink / cancel / undo',
    dir,
  )
})
