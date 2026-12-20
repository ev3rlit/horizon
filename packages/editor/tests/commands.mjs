import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { run, root, ready, stats, settle } from './launch.mjs'
import { add, button, click, download, loaded, shot, tool, field } from './actions.mjs'
import example from '../examples/boreal.commands.json' with { type: 'json' }
const project = async (page) => click(page, '프로젝트 메뉴')
const review = async (page) => {
  await project(page)
  await click(page, '명령 검토')
}
const send = async (page, cmd) =>
  page.locator('input[aria-label="명령 파일"]').setInputFiles({
    name: 'review.commands.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(cmd)),
  })
const dialog = (page) => page.getByRole('dialog')
await run(async ({ open, dir, save }) => {
  const page = await open()
  await ready(page)
  assert.ok(await button(page, '프로젝트 메뉴').isVisible(), 'project menu provides command review')
  await review(page)
  await send(page, example)
  await click(page, '변경 검토')
  await dialog(page)
    .getByText(/commands.denied/)
    .waitFor()
  const denied = await stats(page)
  assert.equal(denied.revision, 0)
  assert.equal(denied.workspace.objects.length, 3)
  await page.getByLabel('게임 쓰기 허용').check()
  await page.getByLabel('tree 선택').uncheck()
  await click(page, '변경 검토')
  await dialog(page)
    .getByText(/commands.dependency/)
    .waitFor()
  await page.getByLabel('tree 선택').check()
  await page.getByLabel('west 선택').uncheck()
  await click(page, '변경 검토')
  await dialog(page)
    .getByText(/architecture.features.east-guard.height/)
    .waitFor()
  await dialog(page).getByText('510', { exact: true }).waitFor()
  assert.equal((await stats(page)).revision, 0)
  await shot(page, dir, 'review')
  await click(page, '검토 취소')
  assert.equal((await stats(page)).revision, 0)
  assert.equal((await stats(page)).layoutRevision, 0)
  await review(page)
  await send(page, example)
  await page.getByLabel('게임 쓰기 허용').check()
  await page.getByLabel('west 선택').uncheck()
  await click(page, '변경 검토')
  await click(page, '선택한 변경 적용')
  await loaded(page, 1)
  await tool(page, 'overview').waitFor()
  assert.equal(await field(page, 'pinned').inputValue(), '510')
  assert.equal(await field(page, 'following').inputValue(), '470')
  const approved = await stats(page)
  assert.equal(approved.layoutRevision, 1)
  await shot(page, dir, 'accepted')
  await project(page)
  await click(page, '그룹 실행 취소')
  await loaded(page, 2)
  assert.deepEqual((await stats(page)).workspace, denied.workspace)
  assert.equal(await field(page, 'pinned').inputValue(), '470')
  await project(page)
  await click(page, '그룹 다시 실행')
  await loaded(page, 3)
  assert.deepEqual((await stats(page)).workspace, approved.workspace)
  assert.equal(await field(page, 'pinned').inputValue(), '510')
  await review(page)
  await send(page, example)
  await page.getByLabel('게임 쓰기 허용').check()
  await click(page, '변경 검토')
  await dialog(page)
    .getByText(/revision.conflict/)
    .waitFor()
  await click(page, '검토 취소')
  await add(page, '에셋 · 재질')
  const layout = await download(page, dir, button(page, '배치 저장'), 'human.editor.json')
  await project(page)
  const commands = await download(page, dir, button(page, '배치 재현 명령 저장'), 'human.commands.json')
  assert.deepEqual(commands.steps[0].package, layout)
  assert.equal(commands.steps.length, 1)
  if (await dialog(page).isVisible()) await click(dialog(page), '닫기')
  await project(page)
  const cliLayout = await download(page, dir, button(page, 'CLI 배치 저장'), 'human.workspace.json')
  assert.deepEqual(cliLayout, layout.workspace)
  const cli = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'packages/cli/src/main.ts',
        'inspect',
        'workspace',
        '-f',
        join(dir, 'human.workspace.json'),
        '--workspace',
        '--selection',
        'scene=west-guard',
        '--json',
      ],
      { cwd: root, encoding: 'utf8' },
    ),
  )
  await save('cli', cli)
  assert.ok(cli.ok)
  const fresh = await open()
  await ready(fresh)
  await review(fresh)
  await send(fresh, commands)
  await click(fresh, '변경 검토')
  await click(fresh, '선택한 변경 적용')
  await dialog(fresh).waitFor({ state: 'hidden' })
  await settle(fresh)
  const actual = await download(fresh, dir, button(fresh, '배치 저장'), 'replayed.editor.json')
  assert.deepEqual(actual, layout)
  const restored = await stats(fresh)
  assert.equal(restored.revision, 0)
  assert.equal(restored.installations, 1)
  await save('report', { denied, approved, restored })
  console.log('PASS permission, dependency, review, cancel, transaction, replay and CLI', dir)
})
