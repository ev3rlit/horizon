import assert from 'node:assert/strict'
import { isMap, parseDocument } from 'yaml'
import { click, field, shot } from '../actions.mjs'
import { fixture, forest, control, manifestName } from './fixture.mjs'

process.env.EDITOR_MODE ??= 'standalone'
const { mode, scenario, save, shortcut } = await import('./electron.mjs')
const { choose, quit } = await import('./steps.mjs')
assert.equal(mode, 'standalone')

// Exercise the command a user opens, with no measurement globals. Observe the
// desktop through visible controls and the project through its original files.
async function desktop({ start, tmp, dir }) {
  const f = await fixture(tmp)
  const expected = structuredClone(f.world)
  const east = expected.architecture.features.find((item) => item.id === 'east-guard')
  assert.equal(east.height, 470)
  east.height = 510
  const verify = async () => {
    const text = (await f.read(forest)).toString()
    const document = parseDocument(text)
    assert.deepEqual(document.errors, [])
    assert.deepEqual(document.warnings, [])
    assert.ok(isMap(document.contents) && !document.contents.flow)
    assert.deepEqual(document.toJS(), expected)
    assert.deepEqual(await f.read(control), f.bytes[control])
    assert.deepEqual(await f.read(manifestName), f.bytes[manifestName])
  }
  const results = []
  for (const step of ['first', 'resumed']) {
    await start(async (ctx) => {
      const { page, report, child } = ctx
      assert.equal(await page.evaluate(() => typeof window.editorMetrics), 'undefined')
      assert.equal(new URL(page.url()).searchParams.has('measure'), false)
      if (process.platform === 'darwin') assert.match(report.launcher, /\/Editor\.command$/)
      const row = page.getByRole('treeitem', { name: forest, exact: true })
      const state = (value) => page.locator('.explorer-document').getByText(value, { exact: true })
      if (step === 'first') await choose(ctx, f.root)
      await row.waitFor()
      assert.equal(await row.getAttribute('aria-selected'), 'true')
      const pinned = field(page, 'pinned')
      const following = field(page, 'following')
      assert.equal(await following.inputValue(), '470')
      const firstTab = page.getByRole('tab', { name: '캔버스 1', exact: true })
      if (step === 'first') {
        assert.equal(await pinned.inputValue(), '470')
        await pinned.fill('510')
        await state('입력 중').waitFor()
        assert.deepEqual(await f.read(forest), f.bytes[forest])
        await shot(page, dir, '01-pending')
        await page.keyboard.press(shortcut + 's')
        await state('저장됨').waitFor()
        await firstTab.dblclick()
        const name = page.getByRole('textbox', { name: '캔버스 이름' })
        await name.fill('산길')
        await name.press('Enter')
        await click(page, '오른쪽으로 분할')
      }
      await page.getByRole('tab', { name: '산길', exact: true }).waitFor()
      await page.locator('canvas.scene:visible').nth(1).waitFor()
      await state('저장됨').waitFor()
      assert.equal(await pinned.inputValue(), '510')
      assert.equal(await following.inputValue(), '470')
      await verify()
      await shot(page, dir, step === 'first' ? '02-saved' : '03-resumed')
      await quit(ctx)
      await verify()
      results.push({
        step,
        pid: child.pid,
        launcher: report.launcher,
        device: report.device,
        exit: report.normalExit,
      })
    })
  }
  assert.notEqual(results[0].pid, results[1].pid)
  await save(dir, 'launcher', results)
  console.log(
    'PASS default launcher without editorMetrics, pending input, one save, named split tab and restored 510/470',
  )
}
await scenario('launcher', desktop, { userLaunch: true })
