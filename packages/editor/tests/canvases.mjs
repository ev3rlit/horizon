import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { copyFile, mkdir } from 'node:fs/promises'
import { run, root, ready, settle, stats } from './launch.mjs'
import { add, button, click, download, field, inputFile, loaded, shot, tool } from './actions.mjs'
const tab = (page, name) => page.getByRole('tab', { name, exact: true })
const all = (page) => page.getByRole('tablist', { name: '캔버스 탭', exact: true })
const panel = (page, name) => page.getByRole('tabpanel', { name, exact: true })
const rename = async (page, before, after) => {
  await tab(page, before).dblclick()
  const input = page.getByRole('textbox', { name: '캔버스 이름' })
  await input.fill(after)
  await input.press('Enter')
  await tab(page, after).waitFor()
}
const scale = (scope) => scope.locator('.board').first().getAttribute('data-scale')
await run(async ({ open, dir, save }) => {
  const page = await open(1600, 968, '&lifetime')
  await ready(page)
  assert.equal(await all(page).count(), 1, 'an existing workspace is the first canvas tab')
  const base = await stats(page)
  const first = tab(page, '캔버스 1')
  assert.equal(await first.getAttribute('aria-selected'), 'true')
  const original = await download(page, dir, button(page, '배치 저장'), 'original.workspace.json')
  assert.deepEqual(original, base.workspace)
  const view = tool(page, 'view')
  const handle = await view.locator('canvas.scene').elementHandle()
  await field(page, 'following').fill('533')
  await click(page, '확대')
  const zoom = await scale(page)
  await rename(page, '캔버스 1', '환경')
  await click(page, '새 캔버스')
  await tab(page, '캔버스 2').waitFor()
  const blank = await stats(page)
  assert.deepEqual(blank.workspace.objects, base.workspace.objects)
  assert.deepEqual(blank.workspace.layout.children[1], { kind: 'canvas', children: [] })
  assert.equal(blank.created, base.created)
  assert.equal(await page.getByRole('dialog').count(), 0)
  await add(page, '월드 뷰포트')
  await page.waitForFunction(() => window.editorMetrics().views[1]?.draws > 0)
  assert.equal(await view.count(), 0)
  const another = await stats(page)
  const nextId = another.views[1].id
  assert.equal(another.compiles, base.compiles)
  assert.equal(another.installations, base.installations)
  const secondCanvas = await tool(page, nextId).locator('canvas.scene').elementHandle()
  await rename(page, '캔버스 2', '구조물')
  await add(page, '인스펙터')
  const inspector = tool(page, 'inspector-1')
  await tool(page, nextId).getByLabel('장면 선택').selectOption('east-guard')
  assert.equal(await field(page, 'inspector-1').inputValue(), '470')
  await click(page, '축소')
  const zoom2 = await scale(page)
  assert.notEqual(zoom, zoom2)
  await shot(page, dir, 'tabs')
  await tab(page, '환경').click()
  assert.equal(await scale(page), zoom)
  assert.equal(await field(page, 'following').inputValue(), '533')
  assert.equal(await handle.evaluate((el) => el.isConnected), true)
  await tab(page, '환경').press('ArrowRight')
  assert.equal(await tab(page, '구조물').getAttribute('aria-selected'), 'true')
  assert.equal(await scale(page), zoom2)
  await click(page, '오른쪽으로 분할')
  assert.equal(await all(page).count(), 2)
  await settle(page)
  const left = panel(page, '환경'),
    right = panel(page, '구조물')
  assert.ok((await left.boundingBox()).x < (await right.boundingBox()).x)
  await shot(page, dir, 'just-split')
  const contained = async (frame, item) => {
    const b = await frame.boundingBox(),
      t = await item.boundingBox()
    return (
      t.x >= b.x &&
      t.y >= b.y &&
      t.x + t.width <= b.x + b.width + 1 &&
      t.y + t.height <= b.y + b.height + 1
    )
  }
  assert.ok(
    await contained(left, tool(page, 'pinned')),
    'a zoomed canvas must stay usable after a split',
  )
  await click(page.getByRole('group', { name: '환경 그룹', exact: true }), '그룹에 맞추기')
  await click(page.getByRole('group', { name: '구조물 그룹', exact: true }), '그룹에 맞추기')
  await settle(page)
  const input = await field(page, 'pinned').boundingBox()
  const surface = await view.locator('canvas.scene').boundingBox()
  assert.ok(input.height >= 26, JSON.stringify(input))
  assert.ok(surface.height > 450, JSON.stringify(surface))
  assert.ok(await handle.evaluate((el) => el.isConnected))
  assert.ok(await secondCanvas.evaluate((el) => el.isConnected))
  assert.equal(await field(page, 'following').inputValue(), '533')
  await field(page, 'following').press('Escape')
  await field(page, 'inspector-1').fill('519')
  await field(page, 'inspector-1').press('Enter')
  await loaded(page, 1)
  assert.equal(await field(page, 'pinned').inputValue(), '519')
  assert.equal(await field(page, 'following').inputValue(), '470')
  assert.equal(await inspector.isVisible(), true)
  const split = await stats(page)
  assert.equal(split.created, 2)
  assert.equal(split.loops, 1)
  assert.equal(split.workspace.layout.kind, 'split')
  assert.equal(split.workspace.layout.axis, 'horizontal')
  await page.getByRole('separator', { name: '캔버스 그룹 분할 비율' }).press('ArrowLeft')
  await shot(page, dir, 'split')
  await click(page.getByRole('group', { name: '구조물 그룹', exact: true }), '새 캔버스')
  await tab(page, '캔버스 3').waitFor()
  await add(page, '월드 뷰포트')
  await page.waitForFunction(() => window.editorMetrics().views.length === 3)
  const count = (await stats(page)).installations
  await tab(page, '캔버스 3').dragTo(tab(page, '환경'), { targetPosition: { x: 5, y: 13 } })
  await settle(page)
  assert.equal(await left.count(), 0)
  const strips = all(page)
  assert.deepEqual(await strips.first().getByRole('tab').allInnerTexts(), ['캔버스 3', '환경'])
  await tab(page, '환경').click()
  await tab(page, '캔버스 3').dragTo(right, {
    targetPosition: { x: 130, y: (await right.boundingBox()).height - 25 },
  })
  await settle(page)
  assert.equal(await all(page).count(), 3)
  await shot(page, dir, 'three')
  await click(page, '배치 실행 취소')
  assert.equal(await all(page).count(), 2)
  assert.equal((await stats(page)).revision, 1)
  await click(page, '배치 다시 실행')
  assert.equal(await all(page).count(), 3)
  await click(page, '캔버스 3 닫기')
  await page.waitForFunction(() => window.editorMetrics().released === 1)
  assert.equal(await all(page).count(), 2)
  assert.equal((await stats(page)).installations, count)
  const saved = await download(page, dir, button(page, '배치 저장'), 'split.editor.json')
  assert.deepEqual(
    saved.notes.tabs.map((t) => t.title),
    ['환경', '구조물'],
  )
  assert.equal(saved.workspace.layout.ratio, 0.475)
  assert.equal(
    saved.workspace.layout.children.every((c) => c.kind === 'tabs' && c.children[0].kind === 'canvas'),
    true,
  )
  await click(page, '프로젝트 메뉴')
  const plain = await download(page, dir, button(page, 'CLI 배치 저장'), 'split.workspace.json')
  // The workspace's relative world path is resolved against the CLI project.
  await mkdir(join(dir, 'worlds'))
  await copyFile(join(root, 'examples/studio/worlds/01-boreal.json'), join(dir, 'worlds/01-boreal.json'))
  const cli = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'packages/cli/src/main.ts',
        'inspect',
        'workspace',
        '-f',
        'split.workspace.json',
        '--project',
        dir,
        '--workspace',
        '--json',
      ],
      { cwd: root, encoding: 'utf8' },
    ),
  )
  assert.deepEqual(cli.value.workspace, plain)
  await save('cli', cli)
  const world = await download(page, dir, button(page, '월드 저장'), 'multi.world.json')
  assert.ok(!('layout' in world || 'tabs' in world))
  const final = await stats(page)
  await page.context().close()
  const fresh = await open(1600, 968)
  await ready(fresh)
  await inputFile(fresh, saved)
  await tab(fresh, '구조물').waitFor()
  await fresh.waitForFunction(() => window.editorMetrics().views[1]?.draws > 0)
  assert.equal(await all(fresh).count(), 2)
  assert.deepEqual((await stats(fresh)).workspace, saved.workspace)
  await shot(fresh, dir, 'restored')
  await fresh.setViewportSize({ width: 375, height: 780 })
  await settle(fresh)
  await tab(fresh, '구조물').click()
  assert.equal(await tool(fresh, nextId).isVisible(), true)
  await tab(fresh, '환경').click()
  assert.equal(await tool(fresh, 'view').isVisible(), true)
  await shot(fresh, dir, 'mobile')
  await fresh.setViewportSize({ width: 1600, height: 968 })
  await settle(fresh)
  assert.equal(await all(fresh).count(), 2)
  await save('report', {
    base,
    another,
    zoom,
    zoom2,
    input,
    surface,
    split,
    final,
    restored: await stats(fresh),
  })
  console.log('PASS canvas tabs, two views, independent pan/zoom and selection, groups, CLI and restore')
})
