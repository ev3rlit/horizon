import assert from 'node:assert/strict'
import { run, settle } from './launch.mjs'
import { download, shot } from './actions.mjs'

await run(async ({ open, dir, save }) => {
  const page = await open(1530, 980, '&sample=materials')
  page.setDefaultTimeout(8500)
  const board = page.locator('.page-layout > .board')
  const node = (id) => board.locator(':scope > .plane > [data-node="' + id + '"]')
  const port = (id, io, p) => node(id).getByLabel([id, io, p].join(' '), { exact: true })
  const snapshot = (name) => download(page, dir, page.getByLabel('그래프 사본 저장'), name + '.json')
  async function center(locator) {
    const box = await locator.boundingBox()
    assert.ok(box)
    return [box.x + box.width / 2, box.y + box.height / 2]
  }
  async function drag(a, b) {
    await page.mouse.move(...a)
    await page.mouse.down()
    await page.mouse.move(...b, { steps: 9 })
    await page.mouse.up()
    await settle(page)
  }
  await page.locator('[data-material="preview"] [data-resolution="112"]').waitFor({ timeout: 90000 })
  await page.getByLabel('머티리얼 예제').selectOption('empty')
  await board.getByText('첫 함수를 추가하세요').waitFor()
  await page.mouse.dblclick(357, 293)
  const search = page.getByRole('searchbox', { name: '함수 추가 검색' })
  await search.fill('brick@1')
  await shot(page, dir, 'picker')
  await search.press('Enter')
  await node('brick').waitFor()
  const base = await node('brick').boundingBox()
  assert.ok(Math.abs(base.x - 357) < 2 && Math.abs(base.y - 293) < 2)
  const library = page.locator('[data-material="library"]')
  await library.getByLabel('함수 검색').fill('crack@1')
  await drag(await center(library.getByLabel('crack@1 추가', { exact: true })), [602, 310])
  await node('crack').waitFor()
  const crack = await node('crack').boundingBox()
  assert.ok(Math.abs(crack.x - 602) < 3 && Math.abs(crack.y - 310) < 3)
  await library.getByLabel('함수 검색').fill('')
  await drag(await center(port('crack', '출력', 'mask')), [873, 525])
  await search.fill('moss@1')
  await shot(page, dir, 'compatible')
  await page.getByLabel('moss@1 mask에 연결', { exact: true }).click()
  await node('moss').waitFor()
  const snapshotA = await snapshot('connected')
  const calls = snapshotA.source.program.compose[1].options.body.compose
  const target = calls.find((c) => c.options.as === 'moss')
  assert.deepEqual(target.options.mask, { ref: 'crack', port: 'mask' })
  assert.equal(target.options.from.ref, 'crack')
  await board.focus()
  await page.keyboard.press('Control+z')
  assert.equal(await node('moss').count(), 0)
  await page.keyboard.press('Control+Shift+z')
  await node('moss').waitFor()
  // Rewire with the mouse and then undo the semantic edit.
  await drag(await center(port('brick', '출력', 'value')), await center(port('moss', '입력', 'from')))
  const changed = await snapshot('rewired')
  assert.equal(changed.source.program.compose[1].options.body.compose.at(-1).options.from.ref, 'brick')
  await board.focus()
  await page.keyboard.press('Control+z')
  await page.keyboard.down('Shift')
  await drag([331, 237], [811, 488])
  await page.keyboard.up('Shift')
  assert.equal(await board.locator('.mt-call.active').count(), 2)
  const movedA = await node('brick').boundingBox(),
    movedB = await node('crack').boundingBox()
  const handle = await center(node('brick').locator('.mt-handle'))
  await drag(handle, [handle[0] + 12, handle[1] + 193])
  const diffA = (await node('brick').boundingBox()).y - movedA.y
  const diffB = (await node('crack').boundingBox()).y - movedB.y
  assert.ok(diffA > 180 && Math.abs(diffA - diffB) < 0.1)
  assert.deepEqual(await snapshot('moved'), snapshotA)
  await shot(page, dir, 'placement')
  const scale = Number(await board.getAttribute('data-scale'))
  await page.mouse.move(...(await center(node('brick'))))
  await page.mouse.wheel(0, -168)
  await page.waitForFunction(
    (s) => Number(document.querySelector('.page-layout > .board').dataset.scale) > s,
    scale,
  )
  await settle(page)
  const zoomed = Number(await board.getAttribute('data-scale'))
  const before = await center(node('brick').locator('.mt-handle'))
  await drag(before, [before[0] + 37, before[1] + 46])
  const after = await center(node('brick').locator('.mt-handle'))
  assert.ok(Math.abs(after[0] - before[0] - 37) < 7 && Math.abs(after[1] - before[1] - 46) < 7)
  const big = structuredClone(snapshotA)
  const body = big.source.program.compose[1].options
  body.body.compose = Array.from({ length: 200 }, (_, i) => ({
    use: 'cast@1',
    options: { as: 'item' + i, seed: i + 1 },
  }))
  body.out = { ref: 'item199' }
  await library
    .getByLabel('JSON · YAML 열기')
    .setInputFiles({
      name: 'many.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(big)),
    })
  await node('item0').waitFor()
  await board.focus()
  await page.keyboard.press('Control+f')
  const find = page.getByRole('searchbox', { name: '노드 찾기' })
  await find.fill('item199')
  await find.press('Enter')
  await node('item199').waitFor()
  assert.equal(await node('item0').count(), 0)
  const mounted = await board.locator('.mt-call').count()
  assert.ok(mounted > 0 && mounted < 60)
  await page.getByRole('button', { name: '미니맵', exact: true }).click()
  await page.locator('.minimap .mini-object').first().waitFor()
  assert.equal(await page.locator('.minimap .mini-object').count(), 200)
  await shot(page, dir, 'many')
  await save('gestures', { scale, zoomed, diffA, diffB, mounted, calls: 200, minimap: 200 })
})
