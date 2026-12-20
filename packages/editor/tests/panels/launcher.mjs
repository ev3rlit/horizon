// Use exactly the application and the example offered to authors, without
// measurement hooks. The only native answer supplied is the folder choice.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { click, reveal, shot, tool } from '../actions.mjs'
import { field, fill } from './steps.mjs'
import { sharing, mapFields, sheet, stamp } from './exchange-steps.mjs'
import { reading } from './composer-steps.mjs'

process.env.EDITOR_MODE ??= 'standalone'
const { scenario, shortcut } = await import('../project/electron.mjs')
const { choose, quit } = await import('../project/steps.mjs')

async function runExample({ start, tmp, dir }) {
  const exercise = join(tmp, 'Panel Lab')
  await promisify(execFile)(process.execPath, [
    '--import',
    'tsx',
    fileURLToPath(new URL('../../scripts/authoring-sample.mjs', import.meta.url)),
    exercise,
  ])
  const project = join(exercise, 'B')
  const path = 'worlds/harbor.world.json'
  const read = (name) => readFile(join(project, name), 'utf8')
  const stored = () => read('everlight.authoring.json')
  const initial = await read(path)
  const expected = JSON.parse(initial)
  expected.simulation.game.entities[0].values = { Hull: { current: 115 } }
  const reports = []
  let kit
  for (const label of ['first', 'resumed']) {
    await start(async (ctx) => {
      const { page, child, report } = ctx
      const first = label === 'first'
      const state = (value) => page.locator('.explorer-document').getByText(value, { exact: true })
      assert.equal(await page.evaluate(() => typeof window.editorMetrics), 'undefined')
      assert.equal(new URL(page.url()).searchParams.has('measure'), false)
      if (process.platform === 'darwin') assert.match(report.launcher, /\/Editor\.command$/)
      if (first) await choose(ctx, project)
      const row = page.getByRole('treeitem', { name: path, exact: true })
      await row.waitFor()
      assert.equal(await row.getAttribute('aria-selected'), 'true')
      if (first) {
        const dialog = await sharing(page)
        await field(dialog, '패널 공유 파일').setInputFiles(join(exercise, 'vitals.library.yaml'))
        await dialog.getByText('미연결 4개', { exact: true }).waitFor()
        await mapFields(dialog, 'field-kit', 'hit')
        await shot(page, dir, 'import')
        await click(dialog, '공유 선언 등록')
        await dialog.getByText('패널과 캔버스를 등록했습니다.').waitFor()
        await click(dialog, '캔버스 새 탭에서 열기')
        await dialog.waitFor({ state: 'hidden' })
        kit = await stored()
        assert.equal(await read(path), initial)
      }
      const tab = page.getByRole('tab', { name: sheet, exact: true })
      await tab.waitFor()
      assert.equal(await tab.getAttribute('aria-selected'), 'true')
      const panel = async (id, name) => {
        await reveal(page, id)
        const view = tool(page, id)
        assert.equal(await field(view, '대상 엔티티').inputValue(), name)
        return view
      }
      const a = await panel('vitals-1', 'Skiff')
      const value = first ? 100 : 115
      assert.equal(await field(a, '초기 체력').inputValue(), String(value))
      await click(a, '플레이 시작')
      assert.equal(await reading(a), value)
      await click(a, '피해')
      const after = await reading(a)
      assert.equal(after, value - 20)
      const observed = Number(await field(a, '남은 체력').getAttribute('value'))
      assert.equal(observed, after / 150)
      await shot(page, dir, label + '-damage')
      const b = await panel('vitals-2', 'Raft')
      const unaffected = await reading(b)
      assert.equal(unaffected, 100)
      assert.equal(await field(b, '초기 체력').inputValue(), '100')
      if (first) {
        await reveal(page, 'vitals-1')
        await fill(a, '초기 체력', 115)
        await state('입력 중').waitFor()
        await shot(page, dir, 'pending')
        await click(a, '변경 적용')
        await state('수정됨').waitFor()
        assert.equal(await reading(a), 80)
        assert.equal(await read(path), initial)
        await page.keyboard.press(shortcut + 's')
      }
      await state('저장됨').waitFor()
      await shot(page, dir, label + '-saved')
      assert.deepEqual(JSON.parse(await read(path)), expected)
      assert.equal(await stored(), kit)
      await quit(ctx)
      assert.deepEqual(JSON.parse(await read(path)), expected)
      assert.equal(await stored(), kit)
      reports.push({ label, pid: child.pid, value, after, unaffected, exit: report.normalExit })
    })
  }
  assert.notEqual(reports[0].pid, reports[1].pid)
  await writeFile(join(dir, 'everlight.authoring.json'), kit)
  await writeFile(join(dir, 'harbor.world.json'), await read(path))
  await stamp(dir, 'observed', reports)
  console.log('PASS default launcher, sample import, 100 → 80, edit and save, 115 → 95, second 100', dir)
}
await scenario('panel-launcher', runExample, { userLaunch: true })
