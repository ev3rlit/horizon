import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { run, ready, settle, stats, root } from './launch.mjs'
import { button, click, tool, field, inputFile, shot, download, drag, reveal } from './actions.mjs'
const original = JSON.parse(
  await readFile(join(root, 'docs/features/spatial-editor/boreal.workspace.json')),
)
await run(async ({ open, dir, save }) => {
  const page = await open()
  await ready(page)
  const board = page.getByLabel('공간 캔버스', { exact: true })
  await click(page, '미니맵')
  await page.getByRole('group', { name: '미니맵' }).waitFor()
  const view = tool(page, 'view')
  const canvas = await view.locator('canvas').elementHandle()
  await field(page, 'following').fill('525')
  await click(page, '공간 탐색')
  await page.getByLabel('북마크 이름').fill('비교 위치')
  await click(page, '현재 위치 저장')
  await page.getByLabel('관계 설명').fill('동쪽 비교')
  await click(page, '설명선 연결')
  await click(page, '닫기')
  const pack = await download(page, dir, button(page, '배치 저장'), 'bookmarks.editor.json')
  assert.deepEqual(pack.workspace, original)
  assert.equal(pack.notes.links[0].label, '동쪽 비교')
  assert.equal(pack.notes.bookmarks[0].name, '비교 위치')
  await shot(page, dir, 'minimap')
  const bounds = await board.boundingBox()
  await page.mouse.move(bounds.x + 15, bounds.y + 16)
  await page.mouse.wheel(0, 680)
  await settle(page)
  await page.locator('.overview').first().waitFor()
  assert.equal(await page.locator('input[type=number]').count(), 0)
  await shot(page, dir, 'overview')
  await click(page, '공간 탐색')
  await click(page, '비교 위치 이동')
  assert.equal(await field(page, 'following').inputValue(), '525')
  await field(page, 'following').press('Escape')
  await click(page, '미니맵')
  await page.keyboard.down('Shift')
  await page.mouse.move(bounds.x + 10, bounds.y + 10)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width - 20, bounds.y + bounds.height - 20, { steps: 9 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await click(page, '선택 묶기')
  const nested = (await stats(page)).workspace.layout
  assert.equal(nested.children.length, 1)
  assert.equal(nested.children[0].content.kind, 'canvas')
  await shot(page, dir, 'nested')
  await drag(page, page.locator('.tile').first().locator(':scope > .group-grip'), 20, 16)
  await click(page, '묶음 풀기')
  assert.equal((await stats(page)).workspace.layout.children.length, 2)
  await click(page, '배치 실행 취소')
  assert.equal((await stats(page)).workspace.layout.children.length, 1)
  await inputFile(page, pack)
  await page.locator('.tile').nth(1).waitFor()
  assert.equal((await stats(page)).revision, 0)
  const data = structuredClone(original)
  for (let i = 0; i < 180; i++) {
    const id = 'remote-' + i
    data.objects.push({ ...original.objects[1], id })
    data.layout.children.push({
      position: [24000 + (i % 15) * 384, 18000 + Math.floor(i / 15) * 360],
      size: [360, 340],
      content: { ref: id },
    })
  }
  await inputFile(page, data)
  await page.waitForFunction(() => window.editorMetrics().workspace.objects.length === 183)
  await settle(page)
  await shot(page, dir, 'overview-all')
  assert.equal(
    await page.locator('.overview').count(),
    data.layout.children.length,
    'Fit must show even widely separated clusters',
  )
  await click(page, '공간 탐색')
  await page.getByLabel('도구 찾기').fill('remote-179')
  await page.getByLabel('도구 찾기').press('Enter')
  await tool(page, 'remote-179').waitFor()
  await settle(page)
  const count = await page.locator('[data-tool]').count()
  assert.ok(count < 20)
  await shot(page, dir, 'distant')
  const sleeping = await stats(page)
  assert.equal(sleeping.views[0].visible, false)
  assert.equal(sleeping.views[0].instance, 1)
  await click(page, '공간 탐색')
  await page.getByLabel('도구 찾기').fill('월드')
  const start = performance.now()
  await page.getByLabel('도구 찾기').press('Enter')
  await view.locator('canvas').waitFor()
  await page.waitForFunction(() => window.editorMetrics().views[0].visible)
  await settle(page)
  const latency = performance.now() - start,
    awake = await stats(page)
  assert.equal(await view.locator('canvas').evaluate((el, c) => el === c, canvas), true)
  assert.equal(awake.compiles, 1)
  assert.equal(awake.installations, 1)
  assert.equal(awake.views[0].listeners, sleeping.views[0].listeners)
  assert.equal(await board.count(), 1)
  await shot(page, dir, 'returned')
  const samples = [latency]
  for (let i = 0; i < 24; i++) {
    await reveal(page, 'remote-179')
    await page.waitForFunction(() => !window.editorMetrics().views[0].visible)
    const away = await stats(page)
    assert.equal(away.pendingFrames, 0)
    await click(page, '공간 탐색')
    const input = page.getByLabel('도구 찾기')
    await input.fill('월드')
    const stamp = performance.now()
    await input.press('Enter')
    await view.locator('canvas').waitFor()
    await page.waitForFunction((n) => window.editorMetrics().views[0].draws > n, away.views[0].draws)
    await settle(page)
    samples.push(performance.now() - stamp)
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const percentile = (q) => Math.round(sorted[Math.ceil(sorted.length * q) - 1] * 10) / 10
  const p50 = percentile(0.5),
    p95 = percentile(0.95),
    end = await stats(page)
  for (const key of ['created', 'loops', 'subscriptions', 'installations', 'compiles'])
    assert.equal(end[key], awake[key])
  for (const key of ['instance', 'listeners']) assert.equal(end.views[0][key], awake.views[0][key])
  for (const key of ['textures', 'geometries', 'renderTargets'])
    assert.equal(end.views[0].memory[key], awake.views[0].memory[key])
  await save('spatial', { count, latency, samples, p50, p95, sleeping, awake, end })
  console.log(
    'Culling',
    count,
    '/ 183 · return incl. Playwright',
    samples.length,
    'samples',
    p50,
    p95,
    'ms',
  )
})
