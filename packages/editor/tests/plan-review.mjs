import assert from 'node:assert/strict'
import { ready, run, stats } from './launch.mjs'
import { add, button, click, tool } from './actions.mjs'

await run(async ({ open, save }) => {
  const page = await open(1500, 960)
  await ready(page)
  const base = await stats(page)
  await add(page, '계획 검토')
  const panel = tool(page, 'plan-review-1')
  const field = (name) => panel.getByLabel(name, { exact: true })
  const see = (text) => panel.getByText(text, { exact: true }).waitFor()
  await see('I-coast · 의도 3판')
  await click(panel, '실행 동의')
  await field('해안 영역').selectOption('east-coast')
  await field('엔티티 한도').fill('8000')
  assert.equal(await panel.locator('.plan-diff ins').count(), 2)
  assert.equal(await button(panel, '실행 동의').isDisabled(), true)
  await click(panel, '수정 확정')
  await see('I-coast · 의도 4판')
  await see('build · build(8000)')
  assert.equal(await button(panel, '실행 동의').isEnabled(), true)

  await field('검토할 계획').selectOption({ label: '물품 구매' })
  await click(panel, '실행 동의')
  assert.equal(await button(panel, '주문 실행').isEnabled(), true)
  await field('목표 수량').fill('1')
  await click(panel, '수정 확정')
  await see('I7 · 의도 4판')
  await see('P2 · 계획 2판')
  assert.equal(await button(panel, '주문 실행').isDisabled(), true)
  await click(panel, '실행 동의')
  await click(panel, '주문 실행')
  await see('구매를 확정했습니다.')
  await see('R1 · 의도 4판 · S1 · applied')
  assert.match(await panel.innerText(), /사용 4 coin/)
  assert.match(
    await panel.innerText(),
    /실제 효과 · cash.debit · stock.remove · items.add · supplied.emit/,
  )
  assert.equal((await stats(page)).revision, base.revision)
  await save('review', { name: 'plan-review', text: await panel.innerText() })
})
