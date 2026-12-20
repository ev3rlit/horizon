import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { scenario, save } from './electron.mjs'
import { fixture, forest, control, manifestName } from './fixture.mjs'
import { choose, opened, idle, quit, pair, pinPair, splitWorkspace, resumeState } from './steps.mjs'
import { shot, tool } from '../actions.mjs'
import { stats, settle } from '../launch.mjs'
import { profileName } from '../../../../desktop/project-profile.cjs'
await scenario('resume', async ({ start, tmp, dir, profile }) => {
  const f = await fixture(tmp)
  await f.extra()
  let first, previous
  await start(async (ctx) => {
    const { page, child } = ctx
    previous = child.pid
    await choose(ctx, f.root)
    await opened(page, forest)
    await idle(page)
    const row = (name) => page.getByRole('treeitem', { name, exact: true })
    await row(control).click()
    await opened(page, control)
    await idle(page)
    await row('empty').click()
    await row('worlds').click()
    await page.getByRole('separator', { name: '탐색기 너비' }).press('ArrowRight')
    await pinPair(page)
    await splitWorkspace(page)
    const view = (await stats(page)).views.find((v) => v.id !== 'view')
    await tool(page, view.id).getByLabel('장면 선택').selectOption('corona')
    await settle(page)
    const live = await stats(page)
    assert.equal(live.layoutChanged, true)
    assert.equal(live.path, control)
    assert.equal(live.explorer.width, 270)
    assert.deepEqual(live.explorer.expanded, ['', 'empty'])
    assert.notEqual(live.activeTab, 'canvas-1')
    first = resumeState(live)
    await shot(page, dir, 'before')
    await save(dir, 'before', first)
    await quit(ctx)
  })
  const record = await readFile(join(profile, profileName), 'utf8')
  assert.ok(
    !record.includes('architecture') && !record.includes('sha256:') && !record.includes('"session"'),
  )
  assert.equal(JSON.parse(record).state.path, control)
  assert.equal(JSON.parse(record).documentId, first.documentId)
  assert.deepEqual(await f.read(control), f.bytes[control])
  const next = structuredClone(f.world)
  next.architecture.features.find((f) => f.id === 'east-guard').height = 584
  next.name = 'Fresh from disk'
  await f.write(control, JSON.stringify(next))
  await start(async (ctx) => {
    const { page, child } = ctx
    assert.notEqual(child.pid, previous)
    await opened(page, control)
    await idle(page)
    await page.waitForFunction(
      () => window.editorMetrics().views.filter((v) => v.draws > 0).length === 2,
    )
    const live = await stats(page)
    await save(dir, 'after', resumeState(live))
    assert.deepEqual(resumeState(live), first)
    assert.equal(live.dirty, false)
    assert.equal(live.layoutChanged, false)
    assert.equal(live.recovery, undefined)
    assert.equal(await page.locator('.world-name').textContent(), next.name)
    assert.equal(
      await page.getByRole('treeitem', { name: 'worlds', exact: true }).getAttribute('aria-expanded'),
      'false',
    )
    assert.equal(await page.getByRole('tab', { name: '북쪽 능선' }).count(), 1)
    assert.equal(await page.locator('canvas.scene:visible').count(), 2)
    await pair(page, 584)
    await shot(page, dir, 'resumed')
    await quit(ctx)
    assert.deepEqual(JSON.parse(await f.read(control)), next)
    assert.deepEqual(await f.read(forest), f.bytes[forest])
    assert.deepEqual(await f.read(manifestName), f.bytes[manifestName])
    console.log(
      'PASS separate processes',
      previous,
      '→',
      child.pid,
      'fresh disk 584/470; stable active tab, split, selections, pins and explorer',
    )
  })
})
