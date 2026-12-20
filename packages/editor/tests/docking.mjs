import assert from 'node:assert/strict'
import { run, ready, settle, stats } from './launch.mjs'
import { button, click, field, tool, shot, download } from './actions.mjs'

const point = async (target, x = 0.5, y = 0.5) => {
  const b = await target.boundingBox()
  return [b.x + b.width * x, b.y + b.height * y]
}
const start = async (page, source, destination) => {
  await page.keyboard.down('Shift')
  await page.mouse.move(...(await point(source.locator('[data-move]'))))
  await page.mouse.down()
  await page.mouse.move(...destination, { steps: 8 })
  await settle(page)
}
const drop = async (page) => {
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await settle(page)
}
await run(async ({ open, dir, save }) => {
  const page = await open()
  await ready(page)
  const view = tool(page, 'view'),
    pin = tool(page, 'pinned'),
    following = tool(page, 'following')
  const canvas = await view.locator('canvas.scene').elementHandle()
  const initial = await stats(page)
  await click(page, '미니맵')
  await settle(page)
  const accessible = await button(view, '재생').evaluate((el) => {
    const b = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
  })
  await shot(page, dir, 'map')
  assert.equal(accessible, true, 'chart must not cover playback')
  await click(page, '미니맵')
  await field(page, 'following').fill('535')
  await start(page, following, await point(view, 0.08, 0.55))
  const hint = page.getByRole('status', { name: '도킹 미리보기' })
  assert.equal(await hint.isVisible(), true, 'show docking location before committing')
  assert.match(await hint.innerText(), /왼쪽/)
  await shot(page, dir, 'preview')
  await page.keyboard.press('Escape')
  await drop(page)
  assert.equal(await hint.count(), 0)
  assert.deepEqual((await stats(page)).workspace, initial.workspace)
  await start(page, pin, await point(view))
  assert.match(await hint.innerText(), /탭/)
  await drop(page)
  assert.equal(await page.getByRole('tablist', { name: '도구 탭' }).getByRole('tab').count(), 2)
  const docked = await stats(page)
  assert.equal(docked.workspace.layout.children[0].content.kind, 'tabs')
  assert.equal(await field(page, 'following').inputValue(), '535')
  await shot(page, dir, 'tab')
  await start(page, pin, [720, 813])
  assert.match(await hint.innerText(), /분리/)
  await drop(page)
  const floated = await stats(page)
  const front = floated.workspace.layout.children.at(-1)
  assert.equal(front.content.ref, 'pinned')
  assert.equal(
    front.position.every((n) => n % 8 === 0),
    true,
  )
  await click(page, '배치 실행 취소')
  assert.deepEqual((await stats(page)).workspace, docked.workspace)
  await click(page, '배치 다시 실행')
  assert.deepEqual((await stats(page)).workspace, floated.workspace)
  await click(page, '분할 배치')
  await click(pin, '도구 메뉴')
  await click(page.getByRole('dialog'), '캔버스로 분리')
  const unwrapped = await download(page, dir, button(page, '배치 저장'), 'floating.workspace.json')
  assert.equal(unwrapped.layout.kind, 'canvas')
  assert.equal(unwrapped.layout.children[0].content.kind, 'split')
  assert.equal(unwrapped.layout.children[1].content.ref, 'pinned')
  await shot(page, dir, 'floated')
  assert.equal(await field(page, 'following').inputValue(), '535')
  assert.equal(await canvas.evaluate((el) => el.isConnected), true)
  const final = await stats(page)
  for (const k of ['compiles', 'installations', 'loops', 'revision']) assert.equal(final[k], initial[k])
  await save('report', { initial, docked, floated, final })
  console.log('PASS dock hints, cancel, tab, snap, float, split to canvas')
})
