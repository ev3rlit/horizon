import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { run, ready, settle, stats, root } from '../launch.mjs'
import { button, click, shot, tool } from '../actions.mjs'
import { field, fill, select } from './steps.mjs'
import { showSheet } from './canvas-steps.mjs'
import { sharing, mapFields } from './exchange-steps.mjs'
import { openComposer, lab, reading, picker } from './composer-steps.mjs'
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
  const composer = await openComposer(page, lab.title)
  await shot(page, dir, 'composer-start-320')
  await click(composer, '현재 체력 선택')
  await fill(composer, '표시 이름', '내구도')
  for (const width of [320, 375, 768, 960, 1200]) {
    await page.setViewportSize({ width, height: 780 })
    await inspect(
      'edit-' + width,
      '.panel-composer,.panel-composer > header,.composer-tools,.composer-properties,.control-actions,.panel-composer > footer',
    )
    const positions = await composer.evaluate((e) => {
      const header = e.querySelector('.panel-composer > header')
      return [
        header.querySelector('.primary').getBoundingClientRect().bottom,
        e.querySelector('.composer-body').getBoundingClientRect().top,
      ]
    })
    reports.at(-1).headerGap = positions[1] - positions[0]
  }
  await page.setViewportSize({ width: 375, height: 780 })
  await click(composer, '패널 저장')
  await button(picker(page), lab.title + ' v2 추가').waitFor()
  await click(picker(page), '닫기')
  const m = await stats(page)
  assert.deepEqual(
    m.notes.definitions.map((d) => d.version),
    [1, 2],
  )
  assert.equal(m.revision, 0)
  await save('geometry', reports)
  const issues = reports.filter((r) => r.values.some((v) => v.overflow > 1) || r.headerGap < 0)
  assert.deepEqual(issues, [])
  console.log(
    'PASS compact sample project, GUI/CLI portable kit, independent damage, version edits, 320..1200',
    dir,
  )
})
