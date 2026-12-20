import assert from 'node:assert/strict'
import io from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { scenario, save } from './electron.mjs'
import { fixture, forest, control, manifestName } from './fixture.mjs'
import { choose, opened, idle, quit, pair } from './steps.mjs'
import { click, shot, tool, field } from '../actions.mjs'
import { stats, settle } from '../launch.mjs'
import { profileName } from '../../../../desktop/project-profile.cjs'

await scenario('recovery', async ({ start, tmp, dir, profile }) => {
  const outcomes = []
  const cases = [
    ['moved', 'project.missing'],
    ['denied', 'project.permission'],
    ['settings', 'project.profile'],
    ['missing', 'profile.pin'],
    ['layout', 'profile.layout'],
    ['document', 'project.missing'],
  ]
  if (process.env.RECOVERY_CASE)
    assert.ok(
      cases.some(([name]) => process.env.RECOVERY_CASE === name),
      'unknown recovery case',
    )
  for (const [kind, code] of cases) {
    if (process.env.RECOVERY_CASE && kind !== process.env.RECOVERY_CASE) continue
    const f = await fixture(tmp, 'Forest-' + kind)
    const userData = profile + '-' + kind
    const privateFile = join(userData, profileName)
    const path = kind === 'document' ? control : forest
    const firstRoot = f.root
    const nextRoot = kind === 'moved' ? join(tmp, 'moved') : firstRoot
    const world = structuredClone(f.world)
    let first
    await start(async (ctx) => {
      first = ctx.child.pid
      const { page, app } = ctx
      await choose(ctx, firstRoot)
      await opened(page, forest)
      await idle(page)
      if (kind === 'document') {
        await page.getByRole('treeitem', { name: control, exact: true }).click()
        await opened(page, control)
        await idle(page)
      }
      if (kind === 'settings') {
        await io.mkdir(privateFile)
        await app.evaluate(({ app }) => app.quit())
        const modal = page.getByRole('dialog', { name: '개인 설정 저장 실패' })
        await modal.waitFor()
        await shot(page, dir, 'save-settings-failure')
        await click(modal, '취소')
        await modal.waitFor({ state: 'hidden' })
        assert.equal(ctx.child.exitCode, null)
        await pair(page)
        await io.rmdir(privateFile)
      }
      if (kind === 'layout') await click(page, '탐색기 접기')
      await quit(ctx)
    }, userData)
    const config = JSON.parse(await io.readFile(privateFile, 'utf8'))
    assert.equal(config.state.path, path)
    if (kind === 'moved') await io.rename(firstRoot, nextRoot)
    if (kind === 'denied') await io.chmod(firstRoot, 0)
    if (kind === 'settings') await io.writeFile(privateFile, '{invalid JSON')
    if (kind === 'layout') {
      assert.equal(config.state.explorer.hidden, true)
      config.state.layout.documents.world = '../not-the-project.json'
      await io.writeFile(privateFile, JSON.stringify(config))
    }
    if (kind === 'document') await io.unlink(f.path(control))
    if (kind === 'missing') {
      world.architecture.features = world.architecture.features.filter((x) => x.id !== 'east-guard')
      await f.write(forest, stringify(world))
    }
    try {
      await start(async (ctx) => {
        const { page, child } = ctx
        assert.notEqual(child.pid, first)
        const notice = page.getByRole('status', { name: '작업 복원 안내' })
        await notice.waitFor()
        await idle(page)
        const current = await stats(page)
        assert.equal(current.recovery, code)
        assert.equal(current.dirty, false)
        await shot(page, dir, kind)
        const file = join(nextRoot, forest)
        if (kind === 'denied') await io.chmod(firstRoot, 0o700)
        const original = await io.readFile(file)
        if (kind === 'missing') {
          assert.equal(current.targets.pinned, 'east-guard')
          assert.equal(await field(page, 'pinned').count(), 0)
          assert.match(await tool(page, 'pinned').innerText(), /east-guard · 대상 없음/)
          await tool(page, 'view').getByLabel('장면 선택').selectOption('corona')
          await settle(page)
          assert.equal((await stats(page)).targets.pinned, 'east-guard')
          assert.equal(await field(page, 'pinned').count(), 0)
        }
        if (kind === 'settings' || kind === 'missing' || kind === 'layout') {
          await click(notice, '기본 배치로 복구')
          await notice.waitFor({ state: 'hidden' })
          if (kind === 'settings')
            assert.equal(JSON.parse(await io.readFile(privateFile, 'utf8')).root, null)
          else assert.equal((await stats(page)).path, forest)
        } else {
          assert.equal(current.project, undefined)
          await choose(ctx, nextRoot, '프로젝트 다시 선택')
          await opened(page, forest)
          await idle(page)
          await pair(page)
        }
        assert.equal((await stats(page)).recovery, undefined)
        await shot(page, dir, kind + '-recovered')
        await quit(ctx)
        assert.deepEqual(await io.readFile(file), original)
        assert.deepEqual(await io.readFile(join(nextRoot, manifestName)), f.bytes[manifestName])
        if (kind === 'document') await assert.rejects(f.read(control), { code: 'ENOENT' })
        else assert.deepEqual(await io.readFile(join(nextRoot, control)), f.bytes[control])
        outcomes.push({ kind, code, first, second: child.pid, exit: ctx.report.normalExit })
        await save(dir, 'outcomes', outcomes)
        console.log('PASS', kind, code, first, '→', child.pid)
      }, userData)
    } finally {
      if (kind === 'denied') await io.chmod(firstRoot, 0o700)
    }
  }
})
