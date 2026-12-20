import assert from 'node:assert/strict'
import { chmod, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { scenario } from '../project/electron.mjs'
import { quit } from '../project/steps.mjs'
import { button, click, shot } from '../actions.mjs'
import { stats } from '../launch.mjs'
import { openProject, emptyProject, field, fill, select } from './steps.mjs'
import { library } from './canvas-steps.mjs'
import { openComposer, picker } from './composer-steps.mjs'
import { downloadTo, stamp, sharing } from './exchange-steps.mjs'
const file = 'everlight.authoring.json'
await scenario('panel-conflicts', async ({ dir, tmp, start, profile }) => {
  const f = await emptyProject(tmp)
  const world = await f.read(f.entry)
  const title = '하늘 조정'
  const draft = join(dir, 'draft.library.json')
  const canvasDraft = join(dir, 'canvas.library.json')
  await start(async (ctx) => {
    const { page } = ctx
    await openProject(ctx, f)
    const panel = await openComposer(page, '환경 속성')
    await fill(panel, '패널 이름', title)
    await fill(panel, '패널 ID', 'sky')
    await click(panel, '패널 저장')
    await picker(page).getByRole('status').waitFor()
    await click(picker(page), title + ' v1 추가')
    const original = await f.read(file)
    const state = await stats(page)
    assert.equal(state.notes.definitions.length, 1)
    await chmod(f.path(file), 0o444)
    const save = await library(page)
    await click(save, '내 캔버스로 저장')
    await fill(save, '캔버스 이름', '하늘 화면')
    await fill(save, '캔버스 ID', 'skies')
    await click(save, '캔버스 저장')
    await save
      .getByRole('alert')
      .getByText(/project.readonly/)
      .waitFor()
    await shot(page, dir, 'canvas-readonly')
    const backup = button(save, '캔버스 제작본 내보내기')
    assert.ok(await backup.isVisible(), 'a failed canvas save needs an independent copy')
    await downloadTo(ctx.app)(backup, canvasDraft)
    const canvas = JSON.parse(await readFile(canvasDraft))
    assert.deepEqual(
      canvas.panels.map((p) => p.id),
      ['sky'],
    )
    assert.deepEqual(
      canvas.canvases.map((p) => p.id),
      ['skies'],
    )
    assert.equal((await stats(page)).notes.recipes, undefined)
    assert.deepEqual(await f.read(file), original)
    await click(save, '닫기')
    const editor = await openComposer(page, title)
    await fill(editor, '패널 이름', title + ' 수정')
    await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    const leave = page.getByRole('dialog', { name: '변경 내용 확인' })
    await leave.waitFor()
    await leave.getByText(/패널 제작/).waitFor({ timeout: 2000 })
    assert.equal(await button(leave, '적용 후 저장').count(), 0)
    await shot(page, dir, 'pending-close')
    await click(leave, '취소')
    await leave.waitFor({ state: 'hidden' })
    assert.equal(ctx.child.exitCode, null)
    assert.equal(await field(editor, '패널 이름').inputValue(), title + ' 수정')
    async function refused(code) {
      await click(editor, '패널 저장')
      await editor
        .getByRole('alert')
        .getByText(new RegExp('project.' + code))
        .waitFor()
      assert.equal(await field(editor, '패널 이름').inputValue(), title + ' 수정')
      const current = await stats(page)
      assert.equal(current.layoutRevision, state.layoutRevision)
      assert.equal(current.pending, 1)
      assert.deepEqual(current.notes, state.notes)
      await shot(page, dir, code)
    }
    await refused('readonly')
    assert.deepEqual(await f.read(file), original)
    await chmod(f.path(file), 0o600)
    const external = original.toString() + '\n'
    await f.write(file, external)
    await refused('conflict')
    assert.equal((await f.read(file)).toString(), external)
    await downloadTo(ctx.app)(button(editor, '제작본 내보내기'), draft)
    const kit = JSON.parse(await readFile(draft))
    assert.deepEqual(
      kit.panels.map((p) => [p.title, p.version]),
      [[title + ' 수정', 2]],
    )
    await click(editor, '닫기')
    await click(editor, '계속 제작')
    assert.equal(await field(editor, '패널 이름').inputValue(), title + ' 수정')
    await click(editor, '닫기')
    await click(editor, '제작 취소')
    await click(picker(page), '닫기')
    assert.equal((await stats(page)).pending, 0)
    assert.deepEqual(await f.read(f.entry), world)
    await quit(ctx)
  })
  await chmod(f.path(file), 0o444)
  await start(async (ctx) => {
    await openProject(ctx, f)
    const share = await sharing(ctx.page)
    const warning = share.getByText(/열 때 패널 파일이 읽기 전용/)
    assert.ok(await warning.isVisible())
    await shot(ctx.page, dir, 'before-import')
    await chmod(f.path(file), 0o600)
    await field(share, '패널 공유 파일').setInputFiles(draft)
    await click(share, '공유 선언 등록')
    await share.getByText('패널과 캔버스를 등록했습니다.').waitFor()
    await click(share, '닫기')
    const retry = await sharing(ctx.page)
    assert.ok(!(await warning.isVisible()))
    await field(retry, '패널 공유 파일').setInputFiles(canvasDraft)
    await retry.getByText('미연결 1개', { exact: true }).waitFor()
    await select(retry, 'skies@1 · 구조물 pinned-target', 'west-guard')
    await click(retry, '공유 선언 등록')
    await retry.getByText('패널과 캔버스를 등록했습니다.').waitFor()
    await click(retry, '닫기')
    const disk = JSON.parse(await f.read(file))
    assert.deepEqual(
      disk.library.canvases.map((r) => r.id),
      ['skies'],
    )
    assert.equal(disk.documents[0].assignments[0].values['pinned-target'], 'west-guard')
    assert.deepEqual(
      disk.library.panels.map((p) => p.version),
      [1, 2],
    )
    assert.deepEqual(await f.read(f.entry), world)
    await stamp(dir, 'recovered', disk)
    await quit(ctx)
  }, profile + '-recovery')
  console.log(
    'PASS readonly, concurrent change, draft kept and reimported from independent profile',
    dir,
  )
})
