import assert from 'node:assert/strict'
import { chmod } from 'node:fs/promises'
import { parse } from 'yaml'
import { scenario, save } from './electron.mjs'
import { fixture, forest, control } from './fixture.mjs'
import { choose, opened, idle, quit } from './steps.mjs'
import { field, click, shot } from '../actions.mjs'
import { stats } from '../launch.mjs'
await scenario('leave', async ({ start, tmp, dir, profile }) => {
  const outcomes = []
  // An independent root and profile per action. Real BrowserWindow.close /
  // app.quit go through the same approval protocol as a native window.
  for (const kind of ['switch', 'window', 'quit']) {
    for (const allow of [true, false]) {
      const label = kind + '-' + (allow ? 'save' : 'discard')
      const f = await fixture(tmp, label)
      await start(
        async (ctx) => {
          const { app, page, report, child } = ctx
          report.label = label
          await choose(ctx, f.root)
          await opened(page, forest)
          await idle(page)
          const prompt = page.getByRole('dialog', { name: '변경 내용 확인' })
          const input = field(page, 'pinned')
          const request = async () => {
            if (kind === 'switch') await page.getByRole('treeitem', { name: control }).click()
            else
              await app.evaluate(({ app, BrowserWindow }, kind) => {
                if (kind === 'quit') app.quit()
                else BrowserWindow.getAllWindows()[0].close()
              }, kind)
            await prompt.waitFor()
            assert.ok(
              (await prompt.innerText()).includes(
                kind === 'switch' ? control : kind === 'quit' ? '앱 종료' : '창 닫기',
              ),
            )
          }
          const check = async () => {
            await prompt.waitFor({ state: 'hidden' })
            await idle(page)
            const m = await stats(page)
            assert.equal(m.path, forest)
            assert.equal(m.drafts.pinned.text, '514')
            assert.equal(child.exitCode, null)
            assert.deepEqual(await f.read(forest), f.bytes[forest])
          }
          await input.fill('514')
          await request()
          await shot(page, dir, label)
          await click(prompt, '취소')
          await check()
          if (allow) {
            await chmod(f.path(forest), 0o444)
            await request()
            await click(prompt, '적용 후 저장')
            await page.getByRole('alert').filter({ hasText: 'project.readonly' }).waitFor()
            await check()
            await shot(page, dir, label + '-blocked')
            await chmod(f.path(forest), 0o644)
            await click(page, '오류 닫기')
          }
          await request()
          const closed = kind === 'switch' ? undefined : page.waitForEvent('close')
          await click(prompt, allow ? '적용 후 저장' : '변경 버리기')
          if (closed) await closed
          else {
            await opened(page, control)
            await idle(page)
            assert.equal((await stats(page)).pending, 0)
          }
          await quit(ctx)
          const world = parse((await f.read(forest)).toString())
          const expected = structuredClone(f.world)
          if (allow) expected.architecture.features.find((f) => f.id === 'east-guard').height = 514
          assert.deepEqual(world, expected)
          assert.deepEqual(await f.read(control), f.bytes[control])
          outcomes.push({
            label,
            cancelled: true,
            ...(allow ? { retryAfterDenied: true } : {}),
            east: allow ? 514 : 470,
            exit: report.normalExit,
          })
          await save(dir, 'outcomes', outcomes)
          console.log('PASS', label, child.pid)
        },
        profile + '-' + label,
      )
    }
  }
})
