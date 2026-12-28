import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { run, stats, ready, settle, root } from './launch.mjs'
import { button, fresh, search, tile } from './rl/canvas.mjs'
import { join } from 'node:path'

await run(async ({ open, dir }) => {
  const page = await open(1440, 960)
  await ready(page)
  page.setDefaultTimeout(12000)
  const original = await stats(page)
  const originalURL = page.url()
  const requests = []
  page.on('request', (req) => {
    if (req.url().includes('/rl/v1/')) requests.push(req.url())
  })
  const board = await fresh(page)
  const empty = await stats(page)
  assert.equal(empty.workspace.objects.length, original.workspace.objects.length)
  assert.equal(empty.workspace.layout.children.at(-1).children.length, 0)
  await page.screenshot({ path: join(dir, 'empty.png') })
  // Opening the tree and browsing its branches must not edit the canvas.
  const tree = page.getByRole('tree', { name: '삽입 항목' })
  const item = (name) => tree.getByRole('treeitem', { name, exact: true })
  const anchor = { x: 378, y: 146 }
  await board.click({ button: 'right', position: anchor })
  const input = page.getByRole('combobox', { name: '삽입 검색' })
  await tree.waitFor()
  const roots = [
    '월드 편집',
    '환경과 연출',
    '게임플레이',
    '실행과 진단',
    '강화학습',
    '레이아웃 템플릿',
    '예제',
  ]
  for (const name of roots) assert.equal(await item(name).getAttribute('aria-expanded'), 'false')
  assert.equal(await tree.locator('[role="treeitem"]:not([aria-expanded="false"])').count(), 0)
  await settle(page)
  await page.screenshot({ path: join(dir, 'folders.png') })
  await item('예제').click()
  await item('Spellimals').click()
  await item('Spellimals 학습 분석').waitFor()
  await item('전투 재생').waitFor()
  assert.equal(await item('학습 세션').count(), 0)
  await item('강화학습').click()
  assert.equal(await item('강화학습').getAttribute('aria-expanded'), 'true')
  assert.equal(await item('보상 그래프').count(), 0)
  await item('학습 모니터링').click()
  await item('보상 그래프').waitFor()
  await settle(page)
  await page.screenshot({ path: join(dir, 'tree.png') })
  await input.fill('전투 재생')
  assert.equal(await tree.count(), 0)
  await page.getByRole('option', { name: '전투 재생', exact: true }).waitFor()
  await input.clear()
  assert.equal(await item('학습 모니터링').getAttribute('aria-expanded'), 'true')
  await input.press('ArrowRight')
  assert.equal(
    await input.getAttribute('aria-activedescendant'),
    await item('학습 세션').getAttribute('id'),
  )
  await input.press('ArrowLeft')
  assert.equal(
    await input.getAttribute('aria-activedescendant'),
    await item('학습 모니터링').getAttribute('id'),
  )
  assert.deepEqual((await stats(page)).workspace, empty.workspace)
  await item('보상 그래프').click()
  await tile(page, 'returns').waitFor()
  const fromTree = await stats(page)
  assert.equal(fromTree.activeTab, empty.activeTab)
  assert.equal(fromTree.workspace.objects.length, empty.workspace.objects.length + 1)
  assert.deepEqual(fromTree.workspace.layout.children.at(-1).children[0].position, [anchor.x, anchor.y])
  await button(page, '배치 실행 취소').click()
  await board.waitFor()
  await board.click({ button: 'right', position: anchor })
  assert.equal(await item('강화학습').getAttribute('aria-expanded'), 'false')
  await item('레이아웃 템플릿').click()
  await item('강화학습 기본 배치').waitFor()
  await input.press('ArrowLeft')
  assert.equal(await item('레이아웃 템플릿').getAttribute('aria-expanded'), 'false')
  await input.press('ArrowRight')
  await item('강화학습 기본 배치').click()
  await button(page, '여기에 삽입').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: '캔버스에 삽입' }).waitFor({ state: 'hidden' })
  assert.deepEqual((await stats(page)).workspace, empty.workspace)
  assert.deepEqual(requests, [])
  const searchBox = await search(page, board, '실행 정보', { x: 120, y: 112 })
  await searchBox.press('Escape')
  assert.deepEqual((await stats(page)).workspace, empty.workspace)
  await search(page, board, '실행 정보', { x: 120, y: 112 })
  await searchBox.press('Enter')
  await page.locator('[data-kind="profiler"]').waitFor()
  const single = await stats(page)
  const layout = single.workspace.layout.children.at(-1)
  assert.deepEqual(layout.children[0].position, [120, 112])
  assert.equal(single.activeTab, empty.activeTab)
  await page.locator('[data-kind="profiler"] .handle').click({ button: 'right' })
  assert.equal(await searchBox.count(), 0)
  await button(page, '배치 실행 취소').click()
  await board.waitFor()
  await search(page, board, 'Spellimals', { x: 330, y: 214 })
  await page.screenshot({ path: join(dir, 'picker.png') })
  await page.getByRole('option', { name: 'Spellimals 학습 분석' }).click()
  await page.screenshot({ path: join(dir, 'preview.png') })
  await button(page, '여기에 삽입').click()
  await tile(page, 'source').waitFor()
  await settle(page)
  const placed = await stats(page)
  assert.equal(placed.activeTab, empty.activeTab)
  assert.equal(placed.workspace.objects.length, original.workspace.objects.length + 14)
  assert.deepEqual(placed.workspace.layout.children.at(-1).children[0].position, [330, 214])
  assert.equal(placed.notes.bindings.length, (original.notes.bindings?.length ?? 0) + 15)
  assert.equal(page.url(), originalURL)
  await page.screenshot({ path: join(dir, 'template.png') })
  assert.deepEqual(requests, [])
  await button(page, '배치 실행 취소').click()
  await board.waitFor()
  assert.deepEqual((await stats(page)).workspace, empty.workspace)
  await button(page, '삽입').click()
  await searchBox.fill('보상 그래프')
  await searchBox.press('Enter')
  await tile(page, 'returns').waitFor()
  assert.equal((await stats(page)).workspace.objects.length, original.workspace.objects.length + 1)
  assert.deepEqual(requests, [])
  assert.equal((await stats(page)).revision, original.revision)
  await button(page, '배치 실행 취소').click()
  await board.waitFor()
  // Panning and zooming must affect placement, even if the popup is clamped at the edge.
  await board.press('ArrowRight')
  await board.press('=')
  await settle(page)
  const point = { x: 1390, y: 720 }
  await search(page, board, '실행 정보', point)
  const popup = await page.getByRole('dialog', { name: '캔버스에 삽입' }).boundingBox()
  assert(popup.x + popup.width <= 1440 && popup.y + popup.height <= 960)
  await searchBox.press('Enter')
  const actual = await page
    .locator('[data-kind="profiler"]')
    .locator('xpath=ancestor::*[contains(@class,"tile")][1]')
    .boundingBox()
  const offset = await page.locator('.board').last().boundingBox()
  assert(Math.abs(actual.x - offset.x - point.x) < 2)
  assert(Math.abs(actual.y - offset.y - point.y) < 2)
  await button(page, '배치 실행 취소').click()
  await board.press('0')
  await settle(page)
  // Build an equivalent subset by hand without using a recipe.
  const surface = page.locator('.board').last()
  for (const [name, kind, x, y] of [
    ['실행과 기록', 'source', 32, 32],
    ['스텝 기록', 'decisions', 32, 282],
    ['에이전트별 행동', 'seats', 348, 282],
  ]) {
    await search(page, surface, name, { x, y })
    await searchBox.press('Enter')
    await tile(page, kind).waitFor()
  }
  await button(page, '캔버스 라이브러리').click()
  await button(page, '연결 편집기').click()
  for (const [from, to] of [
    ['rl-source-1.run', 'rl-decisions-1.run'],
    ['rl-decisions-1.decision', 'rl-seats-1.decision'],
  ]) {
    await button(page, '출력 ' + from).click()
    await button(page, '입력 ' + to).click()
  }
  await page.keyboard.press('Escape')
  assert.equal((await stats(page)).notes.bindings.length, 2)
  await tile(page, 'source').getByTestId('rl-arena').click()
  await tile(page, 'decisions').getByText('13~24틱', { exact: true }).click()
  assert.match(await tile(page, 'seats').innerText(), /13~24틱/)
  await page.screenshot({ path: join(dir, 'manual.png') })
  for (let i = 0; i < 5; i++) await button(page, '배치 실행 취소').click()
  await board.waitFor()
  assert.deepEqual((await stats(page)).workspace, empty.workspace)
  assert.deepEqual(requests, [])
  await page.setViewportSize({ width: 2040, height: 1080 })
  await settle(page)
  const area = page.locator('.board').last()
  await search(page, area, 'Spellimals 학습 분석')
  await searchBox.press('Enter')
  await button(page, '여기에 삽입').click()
  const source = tile(page, 'source')
  await source.waitFor()
  await settle(page)
  await search(page, area, 'Spellimals 학습 분석', { x: 1980, y: 400 })
  await searchBox.press('Enter')
  await button(page, '여기에 삽입').click()
  await source.nth(1).waitFor()
  const both = await stats(page)
  assert.equal(both.notes.bindings.length, 30)
  assert.equal(both.activeTab, empty.activeTab)
  const first = source.nth(0)
  const second = source.nth(1)
  const folder = process.env.RL_EXAMPLE || join(root, 'artifacts/spellimals-learning/03')
  if (!existsSync(join(folder, 'inputs.json'))) {
    await first.getByTestId('rl-arena').click()
    await page.locator('[data-tool="rl-decisions-1"]').getByText('1~12틱', { exact: true }).click()
    await second.getByTestId('rl-arena').click()
    await page.locator('[data-tool="rl-decisions-2"]').getByText('13~24틱', { exact: true }).click()
    assert.match(await page.locator('[data-tool="rl-mask-1"]').innerText(), /1~12틱/)
    assert.match(await page.locator('[data-tool="rl-mask-2"]').innerText(), /13~24틱/)
    assert.deepEqual(requests, [])
    console.log(
      'Verified two independent arena inputs. Set RL_EXAMPLE for the recorded Spellimals case.',
    )
    return
  }
  await first.getByTestId('rl-files').setInputFiles(folder)
  const firstHand = page.locator('[data-tool="rl-hand-1"] [data-rl-key]')
  await firstHand.waitFor()
  const key = await firstHand.getAttribute('data-rl-key')
  await second.getByTestId('rl-arena').click()
  const other = page.locator('[data-tool="rl-decisions-2"]')
  await other.getByText('13~24틱', { exact: true }).click()
  assert.equal(await firstHand.getAttribute('data-rl-key'), key)
  assert.equal(await page.locator('[data-tool="rl-hand-2"] .rl-arena').count(), 0)
  assert.match(await page.locator('[data-tool="rl-mask-2"]').innerText(), /13~24틱/)
  await page.screenshot({ path: join(dir, 'independent.png') })
  const snapshot = await stats(page)
  assert(!JSON.stringify([snapshot.notes, snapshot.workspace]).includes(key))
  await button(page, '배치 실행 취소').click()
  assert.equal(await firstHand.getAttribute('data-rl-key'), key)
  assert.equal((await stats(page)).notes.bindings.length, 15)
  assert.deepEqual(requests, [])
  console.log(
    'context menu: cancel, single, 14 objects / 15 wires, undo, standalone graph, network idle',
  )
})
