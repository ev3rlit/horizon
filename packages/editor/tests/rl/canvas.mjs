import assert from 'node:assert/strict'

export const tile = (page, name) => page.locator('[data-rl-kind="rl-' + name + '"]')
export const section = (page, title) => page.getByRole('tab', { name: title, exact: true }).click()
export const testId = (page, id) => page.getByTestId('rl-' + id)
export const button = (page, name) => page.getByRole('button', { name, exact: true })
export async function fresh(page) {
  await button(page, '새 캔버스').first().click()
  const board = page
    .locator('.board')
    .filter({ has: page.locator('.empty-board-hint') })
    .last()
  await board.waitFor()
  assert.equal(await page.locator('dialog[open]').count(), 0)
  return board
}
export async function search(page, board, query, position = { x: 60, y: 70 }) {
  await board.click({ button: 'right', position })
  const input = page.getByRole('combobox', { name: '삽입 검색' })
  await input.fill(query)
  return input
}
export async function trainingLayout(page, connect = false) {
  const before = page.url()
  const board = await fresh(page)
  const input = await search(page, board, 'Spellimals 학습 분석')
  await input.press('Enter')
  await button(page, '여기에 삽입').click()
  await tile(page, 'source').waitFor()
  assert.equal(page.url(), before)
  if (connect) await connectManager(page)
}
export async function connectManager(page) {
  await testId(tile(page, 'source'), 'connect').click()
  await tile(page, 'source').getByLabel('등록된 실행').waitFor()
}
export async function selectRun(page, id) {
  await tile(page, 'source').getByLabel('등록된 실행').selectOption(id)
}
export async function painted(page, index) {
  for (const n of [0, 1])
    await page.locator('[data-testid="rl-panel-' + n + '"][data-rl-painted="' + index + '"]').waitFor()
}
