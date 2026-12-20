import assert from 'node:assert/strict'
import { readdir, unlink } from 'node:fs/promises'
import { scenario, save } from './electron.mjs'
import { fixture, forest, manifestName, manifest } from './fixture.mjs'
import { choose, opened, idle, pair } from './steps.mjs'
import { click, field, shot, tool } from '../actions.mjs'
import { stats } from '../launch.mjs'
await scenario('switch', async ({ start, tmp, dir }) => {
  const a = await fixture(tmp)
  const b = await fixture(tmp, 'Moon Lake')
  const noFile = await fixture(tmp, 'Without manifest')
  await unlink(noFile.path(manifestName))
  const invalid = await fixture(tmp, 'Broken')
  await unlink(invalid.path(forest))
  await b.write(manifestName, JSON.stringify({ ...manifest, id: 'moon', name: 'Moon Lake' }))
  await start(async (ctx) => {
    const { page } = ctx
    assert.deepEqual(await page.evaluate(() => Object.keys(window.everlightProject).sort()), [
      'run',
      'subscribe',
    ])
    await shot(page, dir, 'start')
    await choose(ctx, a.root)
    await opened(page, forest)
    const first = await stats(page)
    assert.equal(first.project, 'forest-lab')
    assert.match(first.documentId, /^doc-/)
    await pair(page)
    await tool(page, 'view').getByLabel('장면 선택').selectOption('east-guard')
    await field(page, 'pinned').fill('519')
    const element = await tool(page, 'view').locator('canvas.scene').elementHandle()
    const verify = async () => {
      await idle(page)
      const live = await stats(page)
      assert.equal(live.documentId, first.documentId)
      assert.equal(live.targets.following, 'east-guard')
      assert.equal(live.drafts.pinned.text, '519')
      assert.equal(live.revision, 0)
      assert.ok(await element.evaluate((node) => node.isConnected))
    }
    await choose(ctx, null)
    await verify()
    assert.equal(await page.getByRole('alert').count(), 0)
    for (const [target, code] of [
      [invalid, 'manifest.unavailable'],
      [noFile, 'manifest.missing'],
    ]) {
      await choose(ctx, target.root)
      await page.getByRole('alert').filter({ hasText: code }).waitFor()
      await verify()
    }
    await shot(page, dir, 'missing')
    assert.ok(!(await readdir(noFile.root)).includes(manifestName))
    await click(page, '오류 닫기')
    await choose(ctx, b.root)
    await page.getByRole('dialog', { name: '변경 내용 확인' }).waitFor()
    await shot(page, dir, 'keep')
    await click(page, '취소')
    await verify()
    await choose(ctx, b.root)
    await click(page, '변경 버리기')
    await page.waitForFunction(() => window.editorMetrics().project === 'moon')
    await opened(page, forest)
    const next = await stats(page)
    assert.notEqual(first.documentId, next.documentId)
    assert.deepEqual(next.drafts, {})
    assert.deepEqual(await a.read(forest), a.bytes[forest])
    await shot(page, dir, 'switched')
    await save(dir, 'switch', { first, next })
    console.log(
      'PASS two-phase switch, cancel, missing entry and manifest, explicit discard, full session isolation',
    )
  })
})
