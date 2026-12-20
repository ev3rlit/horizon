import assert from 'node:assert/strict'
import { chmod, mkdir } from 'node:fs/promises'
import { scenario, save, shortcut } from './electron.mjs'
import { fixture, forest, control } from './fixture.mjs'
import { choose, opened, idle, pinPair, pair } from './steps.mjs'
import { click, field, shot, tool, loaded, drag } from '../actions.mjs'
import { stats, settle } from '../launch.mjs'
const other = 'other/forest.world.yaml'
const bad = 'broken/bad.world.yaml'
await scenario('explorer', async ({ start, tmp, dir }) => {
  const sample = await fixture(tmp)
  await sample.extra()
  await start(async (ctx) => {
    const { app, page } = ctx
    const row = (name) => page.getByRole('treeitem', { name, exact: true })
    const focus = async (name) =>
      page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, name)
    const canvas = tool(page, 'view').locator('canvas.scene')
    const search = page.getByRole('searchbox', { name: '파일 이름 검색' })
    const divider = page.getByRole('separator', { name: '탐색기 너비' })
    const marks = []
    const inspect = async (path, name) => {
      await opened(page, path)
      await idle(page)
      const data = await stats(page)
      assert.equal(data.workspace.documents.world, path)
      assert.equal(await row(path).getAttribute('aria-selected'), 'true')
      assert.equal(await page.locator('.world-name').textContent(), name)
      marks.push({ path, name, id: data.documentId, revision: data.revision })
      return data
    }
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const locked = sample.path('private')
      await mkdir(locked)
      await sample.write('private/notes.txt', 'example')
      await chmod(locked, 0)
      try {
        await choose(ctx, sample.root)
        await opened(page, forest)
        await row('private').waitFor()
        assert.match(await row('private').getAttribute('aria-description'), /접근 권한 없음.*다시 시도/)
        assert.equal(await row('private').getAttribute('aria-expanded'), null)
        await row('private').press('Enter')
        await focus('private')
        assert.equal(await row('private/notes.txt').count(), 0)
        assert.equal(await page.getByText('빈 폴더', { exact: true }).count(), 0)
        await shot(page, dir, 'folder-denied')
      } finally {
        await chmod(locked, 0o700)
      }
      await row('private').press('ArrowRight')
      await row('private/notes.txt').waitFor()
      assert.doesNotMatch(await row('private').getAttribute('aria-description'), /권한 없음/)
      await shot(page, dir, 'folder-recovered')
      await row('private').press('ArrowLeft')
    } else await choose(ctx, sample.root)
    const first = await inspect(forest, sample.world.name)
    await shot(page, dir, 'start')
    await row('empty').click()
    await page.getByText('빈 폴더', { exact: true }).waitFor()
    await row('empty').press('ArrowLeft')
    assert.equal(await row('empty').getAttribute('aria-expanded'), 'false')
    await row(control).click()
    const json = await inspect(control, sample.world.name)
    assert.notEqual(json.documentId, first.documentId)
    await focus(control)
    await page.keyboard.press('ArrowDown')
    await focus(forest)
    await page.keyboard.press('Enter')
    const again = await inspect(forest, sample.world.name)
    assert.equal(again.documentId, first.documentId)
    await row('worlds').focus()
    await search.fill('unmatched')
    await page.getByText('검색 결과가 없습니다.').waitFor()
    await search.press('Escape')
    await focus('worlds')
    await search.fill('Forest')
    assert.equal(await page.getByRole('treeitem').count(), 2)
    await shot(page, dir, 'duplicates')
    await search.press('ArrowDown')
    await focus(other)
    await page.keyboard.press('Enter')
    const north = await inspect(other, 'North Pass')
    assert.notEqual(first.documentId, north.documentId)
    await shot(page, dir, 'north')
    await row(forest).click()
    await inspect(forest, sample.world.name)
    await pinPair(page)
    await field(page, 'pinned').fill('510')
    await field(page, 'pinned').press('Enter')
    await loaded(page, 1)
    await field(page, 'following').fill('506')
    await drag(page, canvas, 58, 12)
    const before = await stats(page)
    const el = await canvas.elementHandle()
    const verify = async () => {
      await idle(page)
      assert.ok(await el.evaluate((n) => n.isConnected))
      const now = await stats(page)
      assert.equal(now.documentId, first.documentId)
      assert.equal(now.revision, 1)
      assert.ok(now.dirty)
      assert.deepEqual(now.drafts, before.drafts)
      assert.equal(now.drafts.following.text, '506')
      assert.deepEqual(now.workspace, before.workspace)
      assert.deepEqual(now.targets, before.targets)
      assert.deepEqual(now.views[0].pose, before.views[0].pose)
    }
    await row(forest).click()
    await verify()
    await drag(page, divider, 32, 0)
    assert.equal(await divider.getAttribute('aria-valuenow'), '290')
    await divider.press('ArrowRight')
    assert.equal(await divider.getAttribute('aria-valuenow'), '302')
    await click(page, '탐색기 접기')
    assert.ok(await row(forest).isHidden())
    await verify()
    await page.keyboard.press(shortcut + 'b')
    await row(forest).waitFor()
    await verify()
    const resize = async (width, height) => {
      await app.evaluate(
        ({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h),
        [width, height],
      )
      await page.waitForFunction((w) => window.innerWidth === w, width)
      await settle(page)
    }
    await resize(970, 650)
    await shot(page, dir, 'compact')
    await verify()
    await resize(1480, 925)
    await verify()
    await row('broken').click()
    for (const path of ['broken/not-a-world.json', bad]) {
      await row(path).click()
      await page.getByRole('alert').filter({ hasText: path }).waitFor()
      await verify()
    }
    await shot(page, dir, 'invalid')
    await sample.write(bad, sample.bytes[forest])
    await click(page, '다시 시도')
    await page.getByRole('dialog', { name: '변경 내용 확인' }).waitFor()
    await click(page, '취소')
    await verify()
    await field(page, 'following').press('Escape')
    await click(page, '게임 실행 취소')
    await loaded(page, 2)
    await pair(page)
    await row(bad).click()
    await inspect(bad, sample.world.name)
    await shot(page, dir, 'recovered')
    await save(dir, 'explorer', { marks, preserved: before })
    console.log(
      'PASS tree, search, distinct same-name files, roving keys, resizing, load errors, retry, drafts, undo, camera',
    )
  })
})
