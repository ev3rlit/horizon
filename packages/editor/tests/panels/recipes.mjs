import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'
import { run, root, ready, stats, settle } from '../launch.mjs'
import { click, button, tool, field, shot, loaded, reveal, add, closeTool, drag } from '../actions.mjs'
import { select } from './steps.mjs'
import { openSheet, showSheet, copySheet, library, towersInput, switchTab } from './canvas-steps.mjs'
const cli = (...args) =>
  JSON.parse(
    execFileSync(process.execPath, ['--import', 'tsx', 'packages/editor/scripts/canvas.mjs', ...args], {
      cwd: root,
      encoding: 'utf8',
    }),
  )
await run(async ({ open, dir, save }) => {
  const page = await open(1540, 938)
  page.setDefaultTimeout(8500)
  await ready(page)
  const world = await openSheet(page, '월드')
  await tool(page, world.view).getByLabel('장면 선택').selectOption('west-guard')
  const initial = await field(page, world.following).inputValue()
  const modal = await library(page)
  await click(modal, '첨탑 비교 v1 선택')
  await click(modal, '캔버스 새 탭에서 열기')
  await modal.getByText(/연결할 대상을/).waitFor()
  await shot(page, dir, 'missing')
  for (const [key, value] of Object.entries(towersInput)) await select(modal, key, value)
  const ids = await showSheet(page, modal)
  const west = field(page, ids.west)
  await west.fill('523')
  await west.press('Enter')
  await loaded(page, 1)
  assert.notEqual(initial, '523')
  assert.equal(await field(page, ids.east).inputValue(), '470')
  await shot(page, dir, 'towers')
  await switchTab(page, '월드')
  assert.equal(await field(page, world.following).inputValue(), '523')
  await switchTab(page, '첨탑 비교')
  await drag(page, tool(page, ids.view).locator('[data-move]'), 28, 30)
  await click(page, '배치 실행 취소')
  assert.equal(await west.inputValue(), '523')
  assert.equal((await stats(page)).revision, 1)
  await click(page, '배치 다시 실행')
  const saved = await copySheet(page, 'twin', '능선 연구')
  await shot(page, dir, 'library')
  const files = []
  for (const format of ['json', 'yaml']) {
    const [asset] = await Promise.all([
      page.waitForEvent('download'),
      click(saved, '캔버스 ' + format + ' 내보내기'),
    ])
    const file = join(dir, 'twin.canvas.' + format)
    await asset.saveAs(file)
    const original = await readFile(file, 'utf8')
    assert.ok(!original.includes('west-guard'))
    assert.equal(parse(original).base.id, 'towers')
    files.push(cli('check', file))
  }
  assert.deepEqual(files[0], files[1])
  const out = join(dir, 'all-tabs.yaml')
  const converted = cli('tabs', join(dir, 'twin.canvas.json'), out, 'all-tabs')
  assert.deepEqual(converted.tools, ['view', 'east', 'west', 'following'])
  await saved.getByLabel('캔버스 선언 파일').setInputFiles(out)
  await click(saved, '캔버스 가져오기')
  for (const [key, value] of Object.entries(towersInput)) await select(saved, key, value)
  const cliIds = await showSheet(page, saved)
  const m = await stats(page)
  assert.equal(m.targets[cliIds.west], 'west-guard')
  assert.equal(m.targets[cliIds.east], 'east-guard')
  const layout = m.workspace.layout.children.at(-1)
  assert.equal(layout.kind, 'tabs')
  assert.deepEqual(
    layout.children.map((c) => c.ref),
    converted.tools.map((t) => cliIds[t]),
  )
  await tool(page, cliIds.view).getByLabel('장면 선택').selectOption('east-guard')
  assert.equal((await stats(page)).targets[cliIds.following], 'east-guard')
  await shot(page, dir, 'cli-tabs')
  const views = await openSheet(page, 'Gameplay')
  await shot(page, dir, 'gameplay')
  await add(page, '인스펙터')
  const graph = await library(page)
  await click(graph, '연결 편집기')
  const target = views.props + '.target'
  await click(graph, target + ' 연결 해제')
  await click(graph, '출력 ' + views.view + '.selection')
  await click(graph, '입력 ' + target)
  await graph.getByText(/서로 다른 타입/).waitFor()
  assert.equal((await graph.locator('path[d^="M0 "]').count()) >= 3, true)
  await shot(page, dir, 'incompatible')
  await click(graph, '출력 ' + views.tree + '.selection')
  await click(graph, '입력 ' + target)
  const wires = (await stats(page)).notes.bindings.filter((w) => w.to.tool === views.props)
  assert.deepEqual(wires, [
    { from: { tool: views.tree, port: 'selection' }, to: { tool: views.props, port: 'target' } },
  ])
  await shot(page, dir, 'graph')
  await click(graph, '닫기')
  const last = (await stats(page)).workspace.objects.at(-1).id
  await click(tool(page, last), '도구 메뉴')
  const menu = page.getByRole('dialog')
  await menu.getByText('패널 교체', { exact: true }).click()
  await select(menu, '교체할 패널', 'component-editor@1')
  await click(menu, '패널 교체 적용')
  assert.equal(await tool(page, last).getAttribute('data-kind'), 'component-editor')
  await closeTool(page, last)
  assert.equal((await stats(page)).revision, 1)
  await reveal(page, views.rules)
  await page.setViewportSize({ width: 503, height: 767 })
  await settle(page)
  const compact = page.locator('.compact-nav')
  const rows = []
  for (const id of Object.values(views)) {
    const index = (await stats(page)).notes.origins.at(-1).tools.findIndex((t) => t.id === id)
    await compact.getByRole('button').nth(index).click()
    assert.ok(await tool(page, id).isVisible())
    rows.push(id)
  }
  await shot(page, dir, 'compact')
  await page.setViewportSize({ width: 1540, height: 938 })
  await settle(page)
  const gameplay = await copySheet(page, 'studio', '제작 화면')
  const playFiles = []
  for (const format of ['json', 'yaml']) {
    const [asset] = await Promise.all([
      page.waitForEvent('download'),
      click(gameplay, '캔버스 ' + format + ' 내보내기'),
    ])
    const file = join(dir, 'studio.canvas.' + format)
    await asset.saveAs(file)
    playFiles.push(cli('check', file))
  }
  assert.deepEqual(playFiles[0], playFiles[1])
  assert.equal(playFiles[0].bindings.length, 4)
  const tabbed = join(dir, 'studio-flat.json')
  const played = cli('tabs', join(dir, 'studio.canvas.yaml'), tabbed, 'studio-flat')
  await gameplay.getByLabel('캔버스 선언 파일').setInputFiles(tabbed)
  await click(gameplay, '캔버스 가져오기')
  const gameIds = await showSheet(page, gameplay)
  const flat = await stats(page)
  assert.deepEqual(
    flat.workspace.layout.children.at(-1).children.map((c) => c.ref),
    played.tools.map((t) => gameIds[t]),
  )
  assert.equal(flat.notes.bindings.filter((t) => t.from.tool === gameIds.tree).length, 4)
  await shot(page, dir, 'gameplay-cli')
  await save('roundtrip', {
    played,
    gameIds,
    playFiles,
    initial,
    west: 523,
    converted,
    ids,
    cliIds,
    views,
    rows,
    bindings: wires,
    files,
    revision: (await stats(page)).revision,
  })
  console.log(
    'PASS GUI > JSON and YAML > CLI > GUI, selection and placement undo, graph, seven compact panels',
    dir,
  )
})
