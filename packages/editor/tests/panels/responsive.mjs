import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { run, ready, settle, stats, root } from '../launch.mjs'
import { button, click, shot, tool } from '../actions.mjs'
import { derivePanel, rowsOf } from '@everlight/editor/project'
import { field, select } from './steps.mjs'
import { showSheet } from './canvas-steps.mjs'
import { sharing, mapFields } from './exchange-steps.mjs'
import { importPanels, panelPicker, lab, reading } from './composer-steps.mjs'
await run(async ({ open, dir, save }) => {
  const folder = join(dir, 'exercise')
  const command = (...args) =>
    execFileSync(process.execPath, ['--import', 'tsx', ...args], { cwd: root, encoding: 'utf8' })
  command('packages/editor/scripts/authoring-sample.mjs', folder)
  const portable = join(dir, 'compact.library.json')
  command(
    'packages/editor/scripts/canvas.mjs',
    'tabs',
    join(folder, 'vitals.library.yaml'),
    portable,
    'compact',
  )
  const page = await open(320, 750, '&project=open')
  page.setDefaultTimeout(7000)
  const world = JSON.parse(await readFile(join(folder, 'B/worlds/harbor.world.json')))
  world.simulation.game.entities.push({
    kind: 'entity',
    id: 'Pier',
    components: [{ kind: 'component', id: 'Length', initial: 1 }],
    rules: [],
  })
  await page.getByLabel('프로젝트 월드 파일').setInputFiles({
    name: 'harbor.world.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(world)),
  })
  await ready(page)
  const reports = []
  const inspect = async (name, selectors) => {
    await settle(page)
    const values = await page.locator(selectors).evaluateAll((items) =>
      items
        .filter((t) => t.clientWidth)
        .map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect()
          return {
            name: el.className || el.tagName,
            x,
            y,
            width,
            height,
            overflow: el.scrollWidth - el.clientWidth,
          }
        }),
    )
    reports.push({ name, values })
    await shot(page, dir, name)
  }
  const dialog = await sharing(page)
  await field(dialog, '패널 공유 파일').setInputFiles(portable)
  await dialog.getByText('미연결 4개', { exact: true }).waitFor()
  await inspect('review-320', '.recipe-library,.exchange,.exchange-review,.exchange .author-field')
  await mapFields(dialog, 'compact', 'hit')
  const input = 'compact@1 · 엔티티 vitals-2-target'
  const apply = button(dialog, '공유 선언 등록')
  await select(dialog, input, 'Pier')
  assert.ok(await apply.isDisabled(), 'the selected target has no Hull')
  const fault = dialog.getByRole('alert')
  await fault.getByText(/component.missing/).waitFor()
  assert.match(await fault.innerText(), /vitals-2-target.*Pier/)
  assert.equal((await stats(page)).notes.definitions, undefined)
  await fault.scrollIntoViewIfNeeded()
  await shot(page, dir, 'incompatible-320')
  await select(dialog, input, 'Raft')
  await fault.waitFor({ state: 'hidden' })
  assert.ok(await apply.isEnabled())
  await click(dialog, '공유 선언 등록')
  await dialog.getByText('패널과 캔버스를 등록했습니다.').waitFor()
  const ids = await showSheet(page, dialog)
  const nav = page.locator('.compact-nav')
  const vitals = nav.getByRole('button', { name: /체력 실험실/ })
  assert.equal(await vitals.count(), 2)
  await vitals.nth(0).click()
  const one = tool(page, ids['vitals-1'])
  await click(one, '플레이 시작')
  await click(one, '피해')
  assert.equal(await reading(one), 80)
  await inspect('damage-320', '.app > header,.author-panel,.author-target,.author-field,.author-grid')
  await vitals.nth(1).click()
  assert.equal(await reading(tool(page, ids['vitals-2'])), 100)
  assert.equal((await stats(page)).playback.inputs, 1)
  await shot(page, dir, 'second-320')
  const original = (await stats(page)).notes.definitions.find((p) => p.id === lab.id)
  const row = rowsOf(original).rows.find(({ item }) => item.label === '현재 체력').item
  const revision = derivePanel(
    original,
    { ...lab, title: lab.title + '에서 사용하는 대상의 체력 및 내구도 측정 결과', version: 2 },
    { kind: 'replace', row: { ...row, label: '내구도' } },
  )
  await importPanels(page, [revision], {
    'vitals@2 · 컴포넌트 Health': 'Hull',
    'vitals@2 · 이벤트 hit': 'impact',
  })
  const picker = await panelPicker(page)
  await picker.getByRole('searchbox').fill(lab.title)
  await button(picker, lab.title + ' v1 추가').waitFor()
  await button(picker, revision.title + ' v2 추가').waitFor()
  for (const width of [320, 375, 768, 960, 1200]) {
    await page.setViewportSize({ width, height: 780 })
    await inspect(
      'tools-' + width,
      '.tool-picker, .tool-picker > div, .tool-picker .row, .tool-picker .open-in',
    )
    const versions = await picker.locator('button.row small').evaluateAll((items) =>
      items.map((version) => {
        const button = version.parentElement.getBoundingClientRect()
        const box = version.getBoundingClientRect()
        return box.width > 0 &&
          box.right <= button.right &&
          box.left >= button.left &&
          version.scrollWidth <= version.clientWidth
          ? version.textContent
          : null
      }),
    )
    assert.deepEqual(versions, ['v1', 'v2'])
    const boxes = await picker
      .locator('button.row')
      .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()))
    assert.equal(boxes.length, 2)
    assert.equal(boxes[0].height, boxes[1].height)
    assert.ok(boxes[0].bottom <= boxes[1].top || boxes[0].right <= boxes[1].left)
    assert.ok(boxes[0].top === boxes[1].top || boxes[0].left === boxes[1].left)
  }
  await page.setViewportSize({ width: 375, height: 780 })
  await click(picker, '닫기')
  const m = await stats(page)
  assert.deepEqual(
    m.notes.definitions.map((d) => d.version),
    [1, 2],
  )
  assert.equal(m.revision, 0)
  await save('geometry', reports)
  const issues = reports.filter((r) => r.values.some((v) => v.overflow > 1))
  assert.deepEqual(issues, [])
  console.log(
    'PASS compact sample project, GUI/CLI portable kit, independent damage, version picker, 320..1200',
    dir,
  )
})
