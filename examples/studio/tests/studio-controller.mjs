import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  block,
  enclosure,
  controller,
  point,
  post,
  replaceObstacle,
  removeObstacle,
  obstacles,
  slide,
  space,
  stop,
} from '../../../packages/engine/src/physics/index.ts'
import { quantity } from '../../../packages/engine/src/units/index.ts'
import { reviewer } from '../../../packages/engine/src/review.ts'

export async function checkController({ page, panel, editor, time, summary, output }) {
  const deck = space('Deck', 'm')
  const at = (x, z) => point(deck, x, z)
  const layout = controller(
    'Visitor',
    deck,
    quantity('m', 0.25),
    slide(4),
    enclosure('rail', at(0, 0), at(8, 6)),
    obstacles(block('screen', at(2, 1), at(2, 4)), post('drum', at(1, 3), quantity('m', 0.45))),
    removeObstacle('drum'),
    replaceObstacle(block('screen', at(3, 1), at(3, 5))),
    post('winch', at(6, 1.5), quantity('m', 0.7)),
  )
  const name = join(output, 'deck.controller.yaml')
  const text = '# 🚢 갑판\n' + stringify(layout, { aliasDuplicateObjects: false })
  await writeFile(name, text)
  await time.fill('')
  const initial = await summary(name, text)
  assert.equal(initial[0], '이동 경로')
  const input = (label) => panel.getByRole('spinbutton', { name: label, exact: true })
  const button = (label) => panel.getByRole('button', { name: label, exact: true })
  const check = button('경로 검사')
  const map = panel.locator('.course-map')
  const drawn = map.locator('[data-travel-line]')
  const result = panel.locator('[data-travel-state]')
  const token = () => editor.evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd))
  const launch = async (x, z, u, v) => {
    for (const [i, label] of ['출발 X', '출발 Z', '목표 X', '목표 Z'].entries())
      await input(label).fill(String([x, z, u, v][i]))
    await check.click()
  }
  await input('목표 Z').fill('')
  assert.ok(await check.isDisabled())
  await launch(1, 2, 5, 4)
  await result.waitFor()
  assert.equal(await result.getAttribute('data-travel-state'), 'slid')
  assert.match(await result.innerText(), /2\.75, 4 m/)
  const answer = reviewer().preview({
    format: 'yaml',
    name,
    text,
    move: { from: at(1, 2), to: at(5, 4) },
  })
  assert.ok(answer.ok)
  const hit = answer.controller.movement.legs[0].hit.contacts[0]
  const points = (await drawn.getAttribute('points')).split(' ').map((p) => p.split(',').map(Number))
  assert.equal(points.length, 4)
  assert.deepEqual(points[1], points[2])
  assert.equal(points[2][0], points[3][0])
  const wall = button('1구간 screen 접촉 원문')
  await wall.click()
  assert.equal(await token(), text.slice(hit.source.start.offset, hit.source.end.offset))
  assert.match(await token(), /x: 3/)
  await map.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(output, 'controller-path.png') })
  await button('screen 이전 원문').click()
  assert.match(await token(), /x: 2/)
  await button('여기서 출발').click()
  assert.equal(await input('출발 X').inputValue(), '2.75')
  assert.equal(await input('출발 Z').inputValue(), '4')
  assert.equal(await drawn.count(), 0)
  await launch(3, 2, 5, 4)
  const error = panel.locator('.course-error')
  await error.waitFor()
  assert.match(await error.innerText(), /controller.overlap/)
  assert.equal(await result.count(), 0)
  await error.getByRole('button').click()
  assert.equal(await token(), text.slice(hit.source.start.offset, hit.source.end.offset))
  await page.screenshot({ path: join(output, 'controller-rejection.png') })
  await button('출발점 선택').click()
  const rect = await map.boundingBox()
  await map.click({ position: { x: rect.width / 2, y: rect.height / 2 } })
  assert.ok(Math.abs(Number(await input('출발 X').inputValue()) - 4) < 0.06)
  assert.ok(Math.abs(Number(await input('출발 Z').inputValue()) - 3) < 0.06)
  assert.equal(await error.count(), 0)
  await check.click()
  await result.waitFor()
  assert.equal(await result.getAttribute('data-travel-state'), 'arrived')
  if (page.viewportSize()) {
    const size = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 790 })
    await launch(1, 2, 5, 4)
    await result.waitFor()
    await map.scrollIntoViewIfNeeded()
    const overflow = await panel
      .locator('.source-report dl')
      .evaluate((n) => n.scrollWidth - n.clientWidth)
    assert.ok(overflow <= 1, String(overflow))
    await page.screenshot({ path: join(output, 'controller-narrow.png') })
    await page.setViewportSize(size)
  }
  const next = join(output, 'empty.controller.json')
  const blank = JSON.stringify(controller('Bay', space('Bay', 'm'), quantity('m', 0.5), stop()))
  await writeFile(next, blank)
  await summary(next, blank)
  assert.equal(await drawn.count(), 0)
  assert.notEqual(await input('출발 X').inputValue(), '1')
  await time.fill('0.5')
  return { state: 'slid', source: hit.source.source, recovered: 'arrived' }
}
