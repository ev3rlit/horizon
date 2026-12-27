import assert from 'node:assert/strict'
import { chmod, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { definePanel, derivePanel, exportKit } from '@everlight/editor/project'
import { scenario } from '../project/electron.mjs'
import { quit } from '../project/steps.mjs'
import { add, button, click, shot, tool } from '../actions.mjs'
import { stats } from '../launch.mjs'
import { openProject, emptyProject, field, fill, select } from './steps.mjs'
import { library } from './canvas-steps.mjs'
import { downloadTo, stamp, sharing } from './exchange-steps.mjs'
const file = 'everlight.authoring.json'
await scenario('panel-conflicts', async ({ dir, tmp, start, profile }) => {
  const f = await emptyProject(tmp)
  const world = await f.read(f.entry)
  const clouds = {
    id: 'clouds',
    label: '구름량',
    kind: 'value',
    binding: { source: 'parameter', field: 'environment.clouds' },
  }
  const first = definePanel({ id: 'sky', version: 1, title: '하늘 조정', rows: [clouds] })
  const second = derivePanel(
    first,
    { id: 'sky', version: 2, title: '하늘 조정 수정' },
    { kind: 'replace', row: { ...clouds, label: '구름 밀도' } },
  )
  const source = join(dir, 'sky-v1.library.json')
  const update = join(dir, 'sky-v2.library.json')
  await stamp(dir, 'sky-v1.library', exportKit({ definitions: [first] }))
  await stamp(dir, 'sky-v2.library', exportKit({ definitions: [second] }))
  const updateBytes = await readFile(update)
  const canvasDraft = join(dir, 'canvas.library.json')
  await start(async (ctx) => {
    const { page } = ctx
    await openProject(ctx, f)
    const panel = await sharing(page)
    await field(panel, '패널 공유 파일').setInputFiles(source)
    await click(panel, '공유 선언 등록')
    await panel.getByText('패널과 캔버스를 등록했습니다.').waitFor()
    await click(panel, '닫기')
    await add(page, first.title + ' v1')
    await field(tool(page, 'sky-1'), clouds.label).waitFor()
    const original = await f.read(file)
    const state = await stats(page)
    assert.deepEqual(state.notes.definitions, [first])
    assert.equal(state.pending, 0)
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
    const review = await sharing(page)
    await field(review, '패널 공유 파일').setInputFiles(update)
    async function refused(code) {
      await click(review, '공유 선언 등록')
      await review
        .getByRole('alert')
        .getByText(new RegExp('project.' + code))
        .waitFor()
      await review.getByText('sky@2', { exact: true }).waitFor()
      assert.deepEqual(await readFile(update), updateBytes)
      const current = await stats(page)
      assert.equal(current.layoutRevision, state.layoutRevision)
      assert.equal(current.pending, 0)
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
    await click(review, '등록 취소')
    await click(review, '닫기')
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
    await field(share, '패널 공유 파일').setInputFiles(update)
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
    assert.deepEqual(disk.library.panels, [first, second])
    await add(ctx.page, second.title + ' v2')
    const inserted = (await stats(ctx.page)).notes.tools.find((t) => t.kind === 'sky' && t.version === 2)
    assert.ok(inserted)
    await field(tool(ctx.page, inserted.id), '구름 밀도').waitFor()
    assert.deepEqual(await f.read(f.entry), world)
    await stamp(dir, 'recovered', disk)
    await quit(ctx)
  }, profile + '-recovery')
  console.log(
    'PASS public panel versions, readonly and concurrent import failures, independent recovery',
    dir,
  )
})
