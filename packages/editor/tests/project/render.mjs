import assert from 'node:assert/strict'
import { join } from 'node:path'
import { scenario, save } from './electron.mjs'
import { tool, click, field, shot } from '../actions.mjs'
import { stats, settle } from '../launch.mjs'
import { compare } from '../../../../tests/pixels.mjs'
await scenario('render', async ({ start }) =>
  start(async ({ page, dir, report }) => {
    const before = await stats(page)
    assert.deepEqual(before.targets, { pinned: 'east-guard', following: 'west-guard' })
    assert.ok(before.views[0].draws > 0)
    await shot(page, dir, 'boreal')
    const pixels = await tool(page, 'view')
      .locator('canvas.scene')
      .screenshot({ path: join(dir, 'viewport.png') })
    const sample = compare(pixels, pixels)
    const pick = tool(page, 'view').getByLabel('장면 선택')
    await click(tool(page, 'pinned'), '고정 해제')
    await pick.selectOption('east-guard')
    await click(tool(page, 'pinned'), '현재 대상 고정')
    await pick.selectOption('west-guard')
    for (const id of ['pinned', 'following']) assert.equal(await field(page, id).inputValue(), '470')
    await click(page, '새 캔버스')
    await page.waitForFunction(() => window.editorMetrics().views[1]?.draws > 0)
    const tab = (n) => page.getByRole('tab', { name: '캔버스 ' + n, exact: true })
    await tab(1).click()
    await tool(page, 'pinned').waitFor()
    await tab(2).click()
    await click(page, '오른쪽으로 분할')
    await settle(page)
    assert.equal(await page.locator('canvas.scene:visible').count(), 2)
    const after = await stats(page)
    assert.equal(after.workspace.layout.kind, 'split')
    assert.equal(after.compiles, before.compiles)
    assert.deepEqual(after.targets, before.targets)
    await shot(page, dir, 'split')
    await save(dir, 'render', { before, after, sample })
    assert.ok(
      report.workers.some((url) => url.includes('generator.worker')),
      JSON.stringify(report.workers),
    )
    console.log('PASS 3D contrast, worker, pin, selection, switching and split', sample.sigma)
  }),
)
